export async function register() {
  // Durable Object alarms recover Cloudflare jobs independently of the SSR isolate.
  if (globalThis.navigator?.userAgent === "Cloudflare-Workers") return;
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { recoverInterruptedJobs } = await import("./server/db");
    recoverInterruptedJobs();
  }
}
