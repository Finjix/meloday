import { HttpError } from "./errors";
import { config, assertProviderConfiguration } from "./config";

export class ProviderError extends HttpError {
  constructor(public readonly provider: string, public readonly status: number, message: string, public readonly retryable = false) {
    super(status, `PROVIDER_${provider.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}`, message);
    this.name = "ProviderError";
  }
}

export function safeText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function upstreamError(provider: string, service: string, status: number): ProviderError {
  if (status >= 300 && status < 400) {
    return new ProviderError(provider, 502, `${service}返回了重定向，无法读取结果。`);
  }
  if (provider === "minimax-music" && (status === 504 || status === 524)) {
    return new ProviderError(provider, status, `${service}网关等待超时（HTTP ${status}），可稍后重试音乐阶段。`, true);
  }
  const retryable = status === 408 || status === 429 || status >= 500;
  const message = retryable ? `${service}暂时没有响应，请稍后重试。` : `${service}暂时不可用，请稍后再来。`;
  return new ProviderError(provider, status, message, retryable);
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
