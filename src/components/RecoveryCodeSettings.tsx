"use client";

import { useState } from "react";
import { apiFetch } from "@/lib/client";

export function RecoveryCodeSettings() {
  const [password, setPassword] = useState("");
  const [result, setResult] = useState<{ code: string; expiresAt: string } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function issue(event: React.FormEvent) {
    event.preventDefault();
    setError(""); setBusy(true);
    try {
      const next = await apiFetch<{ code: string; expiresAt: string }>("/api/profile/recovery-code", {
        method: "POST", body: JSON.stringify({ password }),
      });
      setResult(next); setPassword("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "暂时无法生成恢复码。");
    } finally { setBusy(false); }
  }

  return <details className="settings-card recovery-settings">
    <summary>账号恢复码</summary>
    <p>忘记密码时，可以用恢复码找回账号。恢复码有效期为一年，只能使用一次。领取新码会立即作废旧码。</p>
    {result ? <div role="status">
      <p>请把恢复码保存在密码管理器或安全的离线位置。此码只在这里显示一次。</p>
      <samp>{result.code}</samp>
      <p>有效至 {new Date(result.expiresAt).toLocaleDateString("zh-CN")}。</p>
      <button type="button" className="button button-ghost" onClick={() => setResult(null)}>已保存，隐藏恢复码</button>
    </div> : <form onSubmit={issue}>
      <label>当前密码<input type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} required maxLength={128} /></label>
      {error && <p className="form-error" role="alert">{error}</p>}
      <button className="button button-ghost" disabled={busy}>领取新恢复码</button>
    </form>}
  </details>;
}
