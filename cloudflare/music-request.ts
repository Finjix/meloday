import { connect } from "cloudflare:sockets";
import { HTTPParser } from "http-parser-js";

const host = "tokenhub.tencentmaas.com";
const path = "/v1/wand/minimax-music/generation";

// TokenHub returns a synchronous result, sometimes several minutes after the
// POST. Keep TLS open to this one origin until its HTTP response is complete.
export async function requestMusic(url: string, init: RequestInit): Promise<Response> {
  if (url !== `https://${host}${path}`) return fetch(url, init);
  if (init.method !== "POST" || typeof init.body !== "string") throw new TypeError("Expected a music generation POST");
  const token = new Headers(init.headers).get("Authorization");
  if (!token) throw new Error("Missing music authorization");
  const signal = init.signal;
  signal?.throwIfAborted();

  const socket = connect({ hostname: host, port: 443 }, { secureTransport: "on", allowHalfOpen: false });
  const close = () => { void socket.close().catch(() => {}); };
  signal?.addEventListener("abort", close, { once: true });
  void socket.closed.catch(() => {});
  const reader = socket.readable.getReader();
  const writer = socket.writable.getWriter();
  const parser = new HTTPParser(HTTPParser.RESPONSE);
  const responseBody = new TransformStream<Uint8Array, Uint8Array>();
  const bodyWriter = responseBody.writable.getWriter();
  void bodyWriter.closed.catch(close);
  let complete = false;
  const bodyChunks: Uint8Array[] = [];
  const response = Promise.withResolvers<Response>();
  let finalHeaders = false;
  parser[HTTPParser.kOnHeadersComplete] = ({ statusCode, headers }) => {
    finalHeaders = statusCode >= 200;
    if (!finalHeaders) return;
    const parsed = new Headers();
    for (let i = 0; i < headers.length; i += 2) parsed.append(headers[i], headers[i + 1]);
    response.resolve(new Response(responseBody.readable, { status: statusCode, headers: parsed }));
  };
  parser[HTTPParser.kOnBody] = (chunk, offset, count) => {
    bodyChunks.push(chunk.subarray(offset, offset + count));
  };
  parser[HTTPParser.kOnMessageComplete] = () => { complete = finalHeaders; };

  const body = new TextEncoder().encode(init.body);
  const head = [`POST ${path} HTTP/1.1`, `Host: ${host}`, `Authorization: ${token}`,
    "Content-Type: application/json", "Accept-Encoding: identity", "Connection: close",
    `Content-Length: ${body.byteLength}`, "", ""].join("\r\n");
  async function exchange() {
    try {
      await socket.opened;
      await writer.write(new TextEncoder().encode(head));
      await writer.write(body);
      while (!complete) {
        const packet = await reader.read();
        signal?.throwIfAborted();
        const parsed = packet.done ? parser.finish() : parser.execute(Buffer.from(packet.value));
        if (parsed instanceof Error) throw parsed;
        if (packet.done && !complete) throw new Error("Music response ended prematurely");
        for (const chunk of bodyChunks) await bodyWriter.write(chunk);
        bodyChunks.length = 0;
      }
      await bodyWriter.close();
    } catch (error) {
      const reason = signal?.aborted ? signal.reason : error;
      response.reject(reason);
      await bodyWriter.abort(reason).catch(() => {});
    } finally {
      signal?.removeEventListener("abort", close);
      reader.releaseLock();
      writer.releaseLock();
      close();
    }
  }
  void exchange();
  return response.promise;
}
