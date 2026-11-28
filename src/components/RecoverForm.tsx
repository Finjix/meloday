"use client";

import Link from "next/link";
import { useState } from "react";
import { apiFetch } from "@/lib/client";
import { BrandMark } from "./AppIcon";
import { notifyAuthChange, useAuth } from "./AuthContext";

export function RecoverForm({ loginHref }: { loginHref: string }) {
  const { refresh } = useAuth();
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    if (form.get("password") !== form.get("confirmPassword")) {
      setError("两次输入的密码不一致。"); return;
    }
    setError(""); setBusy(true);
    try {
      await apiFetch("/api/auth/recover", { method: "POST", body: JSON.stringify({
        username: form.get("username"), code: form.get("code"), password: form.get("password"),
      }) });
      setDone(true);
      notifyAuthChange();
      void refresh();
    } catch (err) { setError(err instanceof Error ? err.message : "暂时无法重置密码。"); }
    finally { setBusy(false); }
  }

  return <main className="auth-page"><section className="auth-card">
    <div className="auth-decoration"><BrandMark /></div>
    <h1>{done ? "密码已重置" : "找回密码"}</h1>
    {done ? <p role="status">所有旧登录已退出。请用新密码登录，并在「我的」领取新的恢复码。</p> : <>
      <p className="auth-intro">请输入你在「我的」中预先保存的恢复码。领取恢复码需要登录并验证当前密码。</p>
      <form onSubmit={submit}>
        <label>用户名<input name="username" autoComplete="username" required minLength={2} maxLength={24} /></label>
        <label>一次性恢复码<input name="code" autoComplete="off" spellCheck={false} required maxLength={64} /></label>
        <label>新密码<input name="password" type="password" autoComplete="new-password" minLength={8} maxLength={128} required /></label>
        <label>确认新密码<input name="confirmPassword" type="password" autoComplete="new-password" minLength={8} maxLength={128} required /></label>
        {error && <p className="form-error" role="alert">{error}</p>}
        <button className="button button-primary" disabled={busy}>{busy ? "正在重置…" : "重置密码"}</button>
      </form>
    </>}
    <p className="auth-switch"><Link href={loginHref}>返回登录</Link></p>
  </section></main>;
}
