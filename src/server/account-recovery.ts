import { createHash, randomBytes } from "node:crypto";
import { hashPassword, verifyPassword } from "./auth";
import { getDb } from "./db";
import { HttpError } from "./errors";
import { getUserByUsername } from "./repositories";

const validityMs = 365 * 24 * 60 * 60 * 1000;

function digestCode(code: string): string {
  return createHash("sha256").update(code.replace(/[-\s]/gu, "").toLowerCase()).digest("hex");
}

export async function issueRecoveryCode(username: string, password: string) {
  const user = getUserByUsername(username);
  if (!user || !await verifyPassword(password, user.passwordHash)) {
    throw new HttpError(403, "PASSWORD_REQUIRED", "当前密码不正确，请重新输入。");
  }
  const code = randomBytes(16).toString("hex").toUpperCase().match(/.{4}/g)!.join("-");
  const expiresAt = new Date(Date.now() + validityMs).toISOString();
  const changed = getDb().prepare(
    "UPDATE users SET recovery_code_hash = ?, recovery_expires_at = ? WHERE id = ? AND password_hash = ?",
  ).run(digestCode(code), expiresAt, user.id, user.passwordHash);
  if (!changed.changes) throw new HttpError(409, "SESSION_CHANGED", "账号状态已变更，请重新登录。");
  return { code, expiresAt };
}

export async function resetUsingRecoveryCode(username: string, code: string, password: string): Promise<void> {
  const passwordHash = await hashPassword(password);
  const db = getDb();
  db.transaction(() => {
    const updated = db.prepare(`
      UPDATE users SET password_hash = ?, recovery_code_hash = NULL, recovery_expires_at = NULL
      WHERE username = ? AND recovery_code_hash = ? AND recovery_expires_at > ? RETURNING id
    `).get(passwordHash, username, digestCode(code), new Date().toISOString()) as { id: string } | undefined;
    if (!updated) throw new HttpError(400, "INVALID_RECOVERY", "用户名或恢复码无效，请核对后重试。");
    db.prepare("DELETE FROM auth_sessions WHERE user_id = ?").run(updated.id);
  })();
}
