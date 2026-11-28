import { createHash, randomBytes, scrypt as nodeScrypt, timingSafeEqual } from "node:crypto";
import { HttpError } from "./errors";
import { createAuthSession, deleteAuthSession, getUserByAuthTokenHash } from "./repositories";
import type { User } from "@/lib/types";

export const SESSION_COOKIE = "meloday_session";
const PASSWORD_PREFIX = "scrypt-v1";
const AUTH_SESSION_DAYS = 30;

function derivePassword(password: string, salt: string, length: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    nodeScrypt(password, salt, length, { N: 16384, r: 8, p: 1 }, (error, derived) => {
      if (error) reject(error);
      else resolve(derived);
    });
  });
}

function cookieValue(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) {
      try {
        return decodeURIComponent(rest.join("="));
      } catch {
        return null;
      }
    }
  }
  return null;
}

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString("hex");
  const derived = await derivePassword(password, salt, 64);
  return `${PASSWORD_PREFIX}$${salt}$${derived.toString("hex")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [prefix, salt, hash] = stored.split("$");
  if (prefix !== PASSWORD_PREFIX || !salt || !hash) return false;
  const expected = Buffer.from(hash, "hex");
  const actual = await derivePassword(password, salt, expected.length);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export function createSessionCookie(userId: string): string {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + AUTH_SESSION_DAYS * 24 * 60 * 60 * 1000).toISOString();
  createAuthSession({ userId, tokenHash: hashToken(token), expiresAt });
  return token;
}

export function clearSessionCookie(request: Request): void {
  const token = cookieValue(request.headers.get("cookie"), SESSION_COOKIE);
  if (token) deleteAuthSession(hashToken(token));
}

export function getRequestUser(request: Request): User | null {
  assertSecureTransport(request);
  const token = cookieValue(request.headers.get("cookie"), SESSION_COOKIE);
  return token ? getUserByAuthTokenHash(hashToken(token)) : null;
}

export function requireRequestUser(request: Request): User {
  const user = getRequestUser(request);
  if (!user) throw new HttpError(401, "UNAUTHENTICATED", "请先登录。");
  return user;
}

export function setSessionCookie(response: Response, token: string, request?: Request): void {
  if (!("cookies" in response)) return;
  const cookieStore = (response as Response & { cookies: { set: (name: string, value: string, options: Record<string, unknown>) => void } }).cookies;
  cookieStore.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production" || Boolean(request && publicRequestOrigin(request).startsWith("https:")),
    path: "/",
    maxAge: AUTH_SESSION_DAYS * 24 * 60 * 60,
  });
}

export function clearSessionCookieOnResponse(response: Response, request?: Request): void {
  if (!("cookies" in response)) return;
  const cookieStore = (response as Response & { cookies: { set: (name: string, value: string, options: Record<string, unknown>) => void } }).cookies;
  cookieStore.set(SESSION_COOKIE, "", { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production" || Boolean(request && publicRequestOrigin(request).startsWith("https:")), path: "/", maxAge: 0 });
}

export function publicRequestOrigin(request: Request): string {
  try {
    // When the app is behind Nginx, request.url can contain the internal
    // Node address rather than the public host that the browser used.
    const protocol = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() || new URL(request.url).protocol.replace(":", "");
    const host = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim() || request.headers.get("host")?.trim();
    return host ? new URL(`${protocol}://${host}`).origin : new URL(request.url).origin;
  } catch {
    throw new HttpError(403, "BAD_ORIGIN", "请求来源不受信任。");
  }
}

function assertSecureTransport(request: Request): void {
  if (process.env.NODE_ENV !== "production") return;
  const url = new URL(publicRequestOrigin(request));
  if (url.protocol !== "https:" && !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) {
    throw new HttpError(403, "HTTPS_REQUIRED", "请通过 HTTPS 访问。");
  }
}

export function assertSameOrigin(request: Request): void {
  assertSecureTransport(request);
  const origin = request.headers.get("origin");
  if (!origin) return;

  const requestOrigin = publicRequestOrigin(request);

  if (origin !== requestOrigin) throw new HttpError(403, "BAD_ORIGIN", "请求来源不受信任。");
}

export function requestClientKey(request: Request): string {
  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || "unknown";
}

export function validateUsername(username: string, maxLength = 24): string {
  const normalized = username.trim();
  const length = Array.from(normalized).length;
  const range = `2-${maxLength}`;
  if (length < 2 || length > maxLength || !/^[\p{L}\p{N}_-]+$/u.test(normalized)) {
    throw new HttpError(400, "INVALID_USERNAME", `用户名需为 ${range} 位字母、数字、下划线或短横线。`);
  }
  return normalized;
}

export function validatePassword(password: string): string {
  if (password.length < 8 || password.length > 128) throw new HttpError(400, "INVALID_PASSWORD", "密码需为 8-128 位。");
  return password;
}
