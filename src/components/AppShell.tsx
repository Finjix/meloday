"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { useAuth } from "./AuthContext";
import { BottomNav } from "./BottomNav";
import { AppIcon, BrandMark } from "./AppIcon";

export function AppShell({ children, title, requireAuth = true }: { children: ReactNode; title?: string; requireAuth?: boolean }) {
  const { user, loading } = useAuth();
  const pathname = usePathname();
  const router = useRouter();

  useEffect(() => {
    if (!loading && requireAuth && !user) router.replace(`/login?next=${encodeURIComponent(pathname)}`);
  }, [loading, requireAuth, user, router, pathname]);

  if (loading || (requireAuth && !user)) {
    return <div className="loading-screen" role="status">
      <div><BrandMark /><p><span className="loading-orbit" />正在准备你的音乐日记…</p></div>
    </div>;
  }

  const section = title ?? (pathname.startsWith("/diary") ? "日记本" : pathname.startsWith("/community") ? "分享" : pathname === "/mine" ? "我的" : "今天");

  return (
    <main className="app-root">
      <div className={user ? "app-shell app-shell--signed-in" : "app-shell"}>
        <header className="topbar">
          <Link href="/" className="brand-mark" aria-label="Meloday 首页"><BrandMark /></Link>
          <div className="topbar-right">
            <span className="topbar-title">{section}</span>
            {user && <>
              <span id="topbar-status" className="topbar-status" />
              <Link className="topbar-profile" href="/mine" aria-label="个人设置"><AppIcon name="profile" /></Link>
            </>}
          </div>
        </header>
        <section key={pathname} className="app-content">{children}</section>
        {user && <BottomNav />}
      </div>
    </main>
  );
}
