export class ApiClientError extends Error {
  constructor(public readonly code: string, message: string, public readonly status: number) {
    super(message);
  }
}

export async function apiFetch<T>(input: RequestInfo | URL, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  if (typeof init?.body === "string" && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  let response: Response;
  try {
    response = await fetch(input, { ...init, headers });
  } catch (error) {
    if (init?.signal?.aborted || (error instanceof Error && error.name === "AbortError")) throw error;
    throw new ApiClientError("NETWORK_ERROR", "网络连接中断，请检查网络后重试。", 0);
  }
  const payload = await response.json().catch(() => null) as { data?: T; error?: { code?: string; message?: string } } | null;
  if (!response.ok) {
    const message = response.status === 413 ? "文件过大，请选择较小的图片再试。" : "请求失败，请稍后再试。";
    throw new ApiClientError(payload?.error?.code ?? "REQUEST_FAILED", payload?.error?.message ?? message, response.status);
  }
  if (!payload || typeof payload !== "object" || !Object.hasOwn(payload, "data")) {
    throw new ApiClientError("INVALID_RESPONSE", "暂时未能读取服务器响应，请稍后重试。", response.status);
  }
  return payload.data as T;
}

export function mediaUrl(id: string | null): string | null {
  return id ? `/media/${encodeURIComponent(id)}` : null;
}

export function formatDate(value: string, today = new Date()): string {
  const date = new Date(value);
  return new Intl.DateTimeFormat("zh-CN", {
    year: date.getFullYear() === today.getFullYear() ? undefined : "numeric",
    month: "long", day: "numeric", weekday: "short",
  }).format(date);
}

export function formatTime(value: string): string {
  return new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit" }).format(new Date(value));
}
