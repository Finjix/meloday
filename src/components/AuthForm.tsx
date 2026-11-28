"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { apiFetch } from "@/lib/client";
import { useAuth, type SignedInSession } from "./AuthContext";
import { clearLegacyHomeCache } from "@/lib/home-drafts";
import { safeReturnPath } from "@/lib/return-path";
import { AppIcon, BrandMark } from "./AppIcon";
import { CreationPrivacy } from "./CreationPrivacy";

export function AuthForm({ mode }: { mode: "login" | "register" }) {
  return <Suspense fallback={<main className="auth-page"><div className="loading-panel">正在准备 Meloday…</div></main>}><AuthFormContent mode={mode} /></Suspense>;
}

function AuthFormContent({ mode }: { mode: "login" | "register" }) {
  const router = useRouter();
  const { acceptSession } = useAuth();
  const next = safeReturnPath(useSearchParams().get("next"));
  const nextQuery = next === "/" ? "" : `?next=${encodeURIComponent(next)}`;
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const isRegister = mode === "register";

  const submit = async (event: React.FormEvent) => {
    event.preventDefault(); setError("");
    if (isRegister && password !== confirmPassword) {
      setError("两次输入的密码不一致。");
      return;
    }
    setBusy(true);
    try {
      const session = await apiFetch<SignedInSession>(`/api/auth/${mode}`, { method: "POST", body: JSON.stringify({ username, password, ...(isRegister ? { confirmPassword } : {}) }) });
      clearLegacyHomeCache();
      acceptSession(session);
      router.replace(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : "暂时无法完成操作。");
    } finally { setBusy(false); }
  };

  return (
    <main className="auth-page">
      <section className="auth-card">
        <div className="auth-decoration"><BrandMark /></div>
        <h1>{isRegister ? "创建音乐日记本" : "登录 Meloday"}</h1>
        <p className="auth-intro">{isRegister ? "把生活里的片段，写成自己的音乐。" : "回到你的日记本，接着写，也接着听。"}</p>
        <form onSubmit={submit}>
          <label>用户名
            <input
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              placeholder={isRegister ? "2-8 位用户名" : undefined}
              autoComplete="username"
              minLength={2}
              maxLength={isRegister ? 8 : 24}
              required
            />
          </label>
          <label>密码
            <input type="password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder={isRegister ? "至少 8 位" : undefined} autoComplete={isRegister ? "new-password" : "current-password"} minLength={8} maxLength={128} required />
          </label>
          {isRegister && <label>确认密码
            <input type="password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} placeholder="再输入一次密码" autoComplete="new-password" minLength={8} maxLength={128} required />
          </label>}
          {error && <p className="form-error" role="alert">{error}</p>}
          <button className="button button-primary button-large" disabled={busy}>
            {busy ? "正在进入…" : isRegister ? "创建账号" : "登录"}
            <AppIcon name="arrowRight" />
          </button>
        </form>
        <p className="auth-switch">{isRegister ? "已经有账号了？" : "还没有账号？"}<Link href={`${isRegister ? "/login" : "/register"}${nextQuery}`}>{isRegister ? "直接登录" : "创建一个"}</Link></p>
        {isRegister ? <p className="account-hint">注册后可在「我的」领取一次性恢复码，用于找回密码。</p> :
          <p className="auth-switch"><Link href={`/recover${nextQuery}`}>忘记密码？</Link></p>}
        {isRegister && <CreationPrivacy />}
      </section>
    </main>
  );
}
