// Authentication can return to the app's navigable pages, including a selected task.
export function safeReturnPath(value: string | null): string {
  if (!value || !value.startsWith("/") || value.startsWith("//") || /[\\\s]/u.test(value)) return "/";
  try {
    const url = new URL(value, "https://meloday.invalid");
    if (url.origin !== "https://meloday.invalid" ||
        !/^\/(?:mine\/?|(?:diary|community)(?:\/[\w-]+)?\/?)?$/.test(url.pathname)) return "/";
    return url.pathname + url.search + url.hash;
  } catch {
    return "/";
  }
}
