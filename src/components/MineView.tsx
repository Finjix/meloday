"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { apiFetch, mediaUrl } from "@/lib/client";
import type { DiaryCheckinStatus, User } from "@/lib/types";
import { useAuth } from "./AuthContext";
import { clearLegacyHomeCache } from "@/lib/home-drafts";
import { validateImageFile } from "@/lib/image-file";
import { AppIcon } from "./AppIcon";
import { PurchaseDialog } from "./PurchaseDialog";
import { RecoveryCodeSettings } from "./RecoveryCodeSettings";
import { CreationPrivacy } from "./CreationPrivacy";

export function MineView() {
  const { refresh, logout } = useAuth();
  const [user, setUser] = useState<User | null>(null);
  const [profileLoading, setProfileLoading] = useState(true);
  const [capacity, setCapacity] = useState<{ used: number; limit: number } | null>(null);
  const [checkin, setCheckin] = useState<DiaryCheckinStatus | null>(null);
  const [agentName, setAgentName] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [fieldError, setFieldError] = useState<"agentName" | "displayName" | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [toast, setToast] = useState("");
  const [purchaseOpen, setPurchaseOpen] = useState(false);
  const toastTimer = useRef<number | null>(null);

  useEffect(() => {
    void apiFetch<{ user: User; capacity: { used: number; limit: number }; checkin: DiaryCheckinStatus }>("/api/profile").then((result) => {
      setUser(result.user); setCapacity(result.capacity); setCheckin(result.checkin);
      setAgentName(result.user.agentName); setDisplayName(result.user.displayName);
    }).catch((err) => setNotice(err instanceof Error ? err.message : "个人资料暂时打不开。")).finally(() => setProfileLoading(false));
  }, []);
  useEffect(() => () => { if (toastTimer.current !== null) window.clearTimeout(toastTimer.current); }, []);

  const showToast = (message: string) => {
    if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    setToast(message);
    toastTimer.current = window.setTimeout(() => { setToast(""); toastTimer.current = null; }, 2400);
  };
  const save = async (event: React.FormEvent) => {
    event.preventDefault(); setNotice(""); setToast("");
    if (!agentName.trim()) { setFieldError("agentName"); return; }
    if (!displayName.trim() || displayName.trim().toLowerCase() === user?.username.toLowerCase()) { setFieldError("displayName"); return; }
    setFieldError(null); setBusy(true);
    try {
      const next = await apiFetch<User>("/api/profile", { method: "PATCH", body: JSON.stringify({ agentName, displayName }) });
      setUser(next); setAgentName(next.agentName); setDisplayName(next.displayName);
      await refresh(); showToast("个人资料已保存。");
    } catch (err) { setNotice(err instanceof Error ? err.message : "保存失败。"); }
    finally { setBusy(false); }
  };
  const upload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0]; if (!file) return;
    input.value = ""; setNotice(""); setToast("");
    const error = validateImageFile(file, "avatar");
    if (error) { setNotice(error); return; }
    setBusy(true);
    const form = new FormData(); form.set("avatar", file);
    try {
      setUser(await apiFetch<User>("/api/profile/avatar", { method: "POST", body: form }));
      await refresh(); showToast("头像已更新。");
    } catch (err) { setNotice(err instanceof Error ? err.message : "头像上传失败。"); }
    finally { setBusy(false); }
  };
  const signOut = async () => {
    setBusy(true); setNotice("");
    try { await logout(); clearLegacyHomeCache(); }
    catch (error) { setNotice(error instanceof Error ? error.message : "退出失败，请重试。"); setBusy(false); }
  };

  if (!user) return profileLoading ? <div className="page-scroll loading-panel"><span className="loading-orbit" />正在打开我的…</div> : <div className="page-scroll"><div className="notice">{notice || "个人资料暂时打不开。"}</div><button className="button button-primary" onClick={() => window.location.reload()}>重新打开</button></div>;
  const usage = capacity ? Math.min(100, (capacity.used / Math.max(capacity.limit, 1)) * 100) : 0;
  const checkedDays = checkin?.rewardReady ? 7 : checkin?.progress ?? 0;
  return <div className="page-scroll mine-page">
    <div className="page-intro profile-heading">
      <div className="profile-avatar" role="img" aria-label={`${user.displayName} 的头像`}>
        {user.avatarAssetId ? <Image src={mediaUrl(user.avatarAssetId)!} alt="" fill sizes="75px" unoptimized /> : <AppIcon name="profile" />}
      </div>
      <div><h1>{user.agentName}</h1><p>个人资料与日记设置</p></div>
    </div>
    {notice && <div className="notice" role="alert">{notice}</div>}
    {toast && <div className="notice notice-toast" role="status">{toast}</div>}
    <section className="settings-card">
      <div className="settings-title">
        <h2><AppIcon name="settings" />个人资料</h2>
        <label className="upload-link"><AppIcon name="photo" />更换头像<input type="file" accept="image/png,image/jpeg,image/webp" onChange={upload} disabled={busy} /></label>
      </div>
      <form onSubmit={save}>
        <label>你希望 Meloday 怎么称呼你<input value={agentName} aria-invalid={fieldError === "agentName"} aria-describedby={fieldError === "agentName" ? "agent-name-error" : undefined} onChange={(event) => { setAgentName(event.target.value); setFieldError(null); }} maxLength={24} /></label>
        {fieldError === "agentName" && <p id="agent-name-error" className="form-error" role="alert">请填写希望 Meloday 使用的称呼。</p>}
        <label>社区公开昵称<input value={displayName} aria-invalid={fieldError === "displayName"} aria-describedby={fieldError === "displayName" ? "display-name-error" : undefined} onChange={(event) => { setDisplayName(event.target.value); setFieldError(null); }} maxLength={40} /></label>
        {fieldError === "displayName" && <p id="display-name-error" className="form-error" role="alert">请填写与登录用户名不同的公开昵称。</p>}
        <button className="button button-primary" disabled={busy}><AppIcon name="check" />{busy ? "保存中…" : "保存设置"}</button>
      </form>
    </section>
    <div className="profile-panels">
      <section className="checkin-section">
        <div className="settings-title"><h2><AppIcon name="calendar" />日记打卡</h2><strong>{checkin?.totalDays ?? 0} 天</strong></div>
        <div className="checkin-days" aria-label={`已完成 ${checkedDays} 天本轮打卡`}>
          {Array.from({ length: 7 }, (_, index) => <i className={index < checkedDays ? "active" : ""} key={index}>{index < checkedDays ? <AppIcon name="check" /> : index + 1}</i>)}
        </div>
        <p>{checkin?.checkedToday ? checkin.rewardReady ? "今天打卡完成，已获得 1 篇日记容量。" : "今天已打卡。" : "每满 7 个打卡日可获得 1 篇日记容量。"}</p>
      </section>
      <section className="capacity-section">
        <div className="settings-title"><h2><AppIcon name="diary" />日记容量</h2><strong>{capacity?.used ?? 0} / {capacity?.limit ?? 30}</strong></div>
        <div className="capacity-track" role="progressbar" aria-label="日记容量使用率" aria-valuenow={Math.round(usage)}><span style={{ width: `${usage}%` }} /></div>
        <button className="button button-ghost" onClick={() => setPurchaseOpen(true)}>查看扩容方案<AppIcon name="next" /></button>
      </section>
    </div>
    {purchaseOpen && <PurchaseDialog onClose={() => setPurchaseOpen(false)} />}
    <RecoveryCodeSettings />
    <CreationPrivacy />
    <div className="logout-section"><button className="button button-ghost logout-button" onClick={() => void signOut()} disabled={busy}><AppIcon name="logout" />退出登录</button></div>
  </div>;
}
