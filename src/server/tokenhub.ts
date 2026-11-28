import { HttpError } from "./errors";
import { config, assertProviderConfiguration } from "./config";

export class ProviderError extends HttpError {
  constructor(public readonly provider: string, public readonly status: number, message: string) {
    super(status, `PROVIDER_${provider.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}`, message);
    this.name = "ProviderError";
  }
}

export function safeText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function tokenHubFailureMessage(payload: { error?: { message?: unknown }; base_resp?: { status_msg?: unknown }; message?: unknown } | null, service: string, status: number): string {
  const detail = safeText(payload?.error?.message) || safeText(payload?.base_resp?.status_msg) || safeText(payload?.message);
  if (detail) return detail;
  if (status === 402) return `${service}服务未开通或额度不足，请在 TokenHub 控制台开通对应模型或检查余额。`;
  return `${service}失败（${status}）。`;
}

export async function tokenHubChat(system: string, user: string, maxTokens = 1600): Promise<string> {
  assertProviderConfiguration();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), config.generationTimeoutMs);
  try {
    const response = await fetch(`${config.tokenHubBaseUrl}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${config.tokenHubApiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model: config.textModel, messages: [{ role: "system", content: system }, { role: "user", content: user }], temperature: 0.4, max_tokens: maxTokens, stream: false }),
      signal: controller.signal,
    });
    const payload = await response.json().catch(() => null) as { choices?: Array<{ message?: { content?: unknown } }>; error?: { message?: unknown }; base_resp?: { status_msg?: unknown }; message?: unknown } | null;
    if (!response.ok) throw new ProviderError("tokenhub", response.status, tokenHubFailureMessage(payload, "文本服务", response.status));
    const content = safeText(payload?.choices?.[0]?.message?.content);
    if (!content) throw new ProviderError("tokenhub", 502, "TokenHub 没有返回文本内容。");
    return content;
  } catch (error) {
    if (error instanceof ProviderError) throw error;
    if (error instanceof DOMException && error.name === "AbortError") throw new ProviderError("tokenhub", 504, "文本服务响应超时。");
    throw new ProviderError("tokenhub", 502, "无法连接文本服务。");
  } finally {
    clearTimeout(timeout);
  }
}
