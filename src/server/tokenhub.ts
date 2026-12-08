import { HttpError } from "./errors";
import { config, assertProviderConfiguration } from "./config";

export type MusicDiagnostic = {
  entrance: "主入口" | "自定义入口";
  operation: "准备音乐参数" | "发送音乐生成请求" | "读取返回的音频数据" | "下载返回的音频";
  elapsedMs: number;
  attemptMs: number;
  upstreamHttpStatus?: number;
  transport?: string;
};

export class ProviderError extends HttpError {
  constructor(public readonly provider: string, public readonly status: number, message: string, public readonly retryable = false, public readonly musicDiagnostic?: MusicDiagnostic) {
    super(status, `PROVIDER_${provider.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}`, message);
    this.name = "ProviderError";
  }
}

export function safeText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function upstreamError(provider: string, service: string, status: number): ProviderError {
  const isMusic = provider === "minimax-music";
  const http = isMusic ? `（上游 HTTP ${status}）` : "";
  const redirect = status >= 300 && status < 400;
  const retryable = status === 408 || status === 429 || status >= 500;
  let message = retryable ? `${service}暂时没有响应${http}，请稍后重试。` : `${service}暂时不可用${http}，请稍后再来。`;
  if (redirect) message = `${service}返回了重定向${http}，无法读取结果。`;
  else if (isMusic && (status === 401 || status === 403)) message = `${service}未接受本次授权${http}。`;
  else if (isMusic && status === 429) message = `${service}限制了请求频率${http}，请稍后重试。`;
  else if (isMusic && (status === 504 || status === 524)) message = `${service}网关等待超时${http}，可稍后重试音乐阶段。`;
  else if (isMusic && status >= 500) message = `${service}返回错误${http}，请稍后重试。`;
  return new ProviderError(provider, redirect ? 502 : status, message, retryable);
}

export function providerSignal(cancel?: AbortSignal, timeoutMs = config.generationTimeoutMs): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  return cancel ? AbortSignal.any([cancel, timeout]) : timeout;
}

export function connectionError(provider: string, service: string, error: unknown): ProviderError {
  if (error instanceof ProviderError) return error;
  const timedOut = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
  return new ProviderError(provider, timedOut ? 504 : 502, timedOut ? `${service}响应超时。` : `无法连接${service}。`, true);
}

type TransportRule = { label: string; codes: string[]; names?: string[]; pattern: RegExp; status?: 504 };
const musicTransportRules: TransportRule[] = [
  {
    label: "请求超时", status: 504, names: ["TimeoutError"],
    codes: ["ETIMEDOUT", "ESOCKETTIMEDOUT", "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT"],
    pattern: /\b(?:operation|connection|request|socket) (?:has )?timed out\b/i,
  },
  {
    label: "请求已中止", status: 504, names: ["AbortError"], codes: ["ABORT_ERR", "UND_ERR_ABORTED", "ECANCELED"],
    pattern: /\b(?:operation|request) (?:was |has been )?aborted\b/i,
  },
  {
    label: "跨请求 I/O 受限", codes: [],
    pattern: /I\/O.{0,120}(?:different|another) request|one request handler.{0,120}(?:another|different) request/i,
  },
  {
    label: "运行时调用方式无效", codes: ["ERR_INVALID_THIS"],
    pattern: /illegal invocation|incorrect .this. reference|incompatible receiver/i,
  },
  {
    label: "运行时拒绝请求", names: ["NotSupportedError", "InvalidStateError", "SecurityError"],
    codes: ["ERR_INVALID_ARG_TYPE", "ERR_INVALID_ARG_VALUE", "ERR_INVALID_URL", "ERR_INVALID_CHAR", "UND_ERR_INVALID_ARG"],
    pattern: /unsupported (?:redirect|cache|method|scheme)|redirect mode|invalid (?:url|header)|not a valid (?:url|arguments?|http header)|not implemented|not supported/i,
  },
  {
    label: "DNS 解析失败", codes: ["ENOTFOUND", "EAI_AGAIN", "EAI_FAIL", "ENODATA"],
    pattern: /DNS (?:lookup|resolution) (?:failed|error)|could not resolve host|getaddrinfo (?:ENOTFOUND|EAI_AGAIN)/i,
  },
  {
    label: "TLS 握手或证书验证失败",
    codes: ["CERT_HAS_EXPIRED", "CERT_NOT_YET_VALID", "DEPTH_ZERO_SELF_SIGNED_CERT", "SELF_SIGNED_CERT_IN_CHAIN",
      "UNABLE_TO_VERIFY_LEAF_SIGNATURE", "UNABLE_TO_GET_ISSUER_CERT_LOCALLY", "ERR_TLS_CERT_ALTNAME_INVALID", "ERR_SSL_WRONG_VERSION_NUMBER", "ERR_SSL_SSLV3_ALERT_HANDSHAKE_FAILURE"],
    pattern: /(?:TLS|SSL)(?:\/TLS)? (?:handshake|certificate|connection) (?:failed|error)|certificate (?:has expired|verify failed|validation failed)|self[- ]signed certificate/i,
  },
  {
    label: "连接被拒绝或不可达", codes: ["ECONNREFUSED", "EHOSTUNREACH", "ENETUNREACH"],
    pattern: /connection refused|(?:host|network) is unreachable/i,
  },
  {
    label: "连接已断开", codes: ["ECONNRESET", "EPIPE", "UND_ERR_SOCKET", "ERR_STREAM_PREMATURE_CLOSE"],
    pattern: /connection (?:was |has been )?(?:lost|reset|closed)|socket hang up|other side closed|peer disconnected|premature close/i,
  },
];

function musicTransportFailure(error: unknown) {
  type Cause = { code?: unknown; name?: unknown; message?: unknown; cause?: unknown };
  const causes: Cause[] = [];
  for (let current = error; current && typeof current === "object" && causes.length < 4; current = (current as Cause).cause) {
    causes.push(current as Cause);
  }
  // Native messages may contain a URL, headers, or a request body. Only return fixed labels and exact allowlisted codes.
  for (const { code } of causes) {
    const rule = typeof code === "string" && musicTransportRules.find(rule => rule.codes.includes(code));
    if (rule) return { label: `${rule.label}（${code}）`, status: rule.status ?? 502 };
  }
  for (const rule of musicTransportRules) {
    if (causes.some(({ name, message }) => (typeof name === "string" && rule.names?.includes(name)) || (typeof message === "string" && rule.pattern.test(message.slice(0, 512))))) {
      return { label: rule.label, status: rule.status ?? 502 };
    }
  }
  const nativeType = [TypeError, RangeError, SyntaxError, ReferenceError, URIError, EvalError, AggregateError, DOMException, Error].find(type => error instanceof type);
  return { label: nativeType?.name ?? "未知异常类型", status: 502 };
}

export function musicRequestError(error: unknown, context: MusicDiagnostic): ProviderError {
  const location = `${context.entrance}，${context.operation}，耗时 ${context.elapsedMs} 毫秒`;
  if (error instanceof ProviderError) {
    return new ProviderError(error.provider, error.status, `${error.message.replace(/。$/, "")}（${location}）。`, context.operation === "发送音乐生成请求" && context.upstreamHttpStatus === 429, context);
  }
  const failure = musicTransportFailure(error);
  const http = context.upstreamHttpStatus !== undefined ? `，已收到上游 HTTP ${context.upstreamHttpStatus}`
    : context.operation === "准备音乐参数" ? "" : "，未收到上游 HTTP 响应";
  const message = `${context.operation}失败，${failure.label}（${context.entrance}${http}，耗时 ${context.elapsedMs} 毫秒）。`;
  return new ProviderError("minimax-music", failure.status, message, false, { ...context, transport: failure.label });
}

export async function tokenHubChat(system: string, user: string, maxTokens = 1600, cancel?: AbortSignal): Promise<string> {
  assertProviderConfiguration();
  // Keep the conversation responsive even when the music service needs several minutes.
  const signal = providerSignal(cancel, Math.min(config.generationTimeoutMs, 60000));
  try {
    const response = await fetch(`${config.tokenHubBaseUrl}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${config.tokenHubApiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model: config.textModel, messages: [{ role: "system", content: system }, { role: "user", content: user }], temperature: 0.4, max_tokens: maxTokens, stream: false }),
      signal,
    });
    if (!response.ok) throw upstreamError("tokenhub", "文字服务", response.status);
    const payload = await response.json() as { choices?: Array<{ message?: { content?: unknown } }> };
    const content = safeText(payload?.choices?.[0]?.message?.content);
    if (!content) throw new ProviderError("tokenhub", 502, "暂时无法整理这段文字。", true);
    return content;
  } catch (error) {
    throw connectionError("tokenhub", "文字服务", error);
  }
}
