"use client";

import Image from "next/image";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { useAuth } from "./AuthContext";
import { BottomNav, type NavPage } from "./BottomNav";
import { BrandMark } from "./AppIcon";

export function AppShell({ children, page, requireAuth = true, guestContent }: { children: ReactNode; page: NavPage; requireAuth?: boolean; guestContent?: ReactNode }) {
  const { user, loading, error, refresh } = useAuth();
  const pathname = usePathname();
  const router = useRouter();

  useEffect(() => {
    if (!error && !loading && requireAuth && !user && !guestContent) {
      const next = pathname + window.location.search + window.location.hash;
      router.replace(`/login?next=${encodeURIComponent(next)}`);
    }
  }, [error, loading, requireAuth, user, guestContent, router, pathname]);

  if (!loading && error && requireAuth && !user) return <main className="loading-screen"><div>
    <p role="alert">暂时无法读取登录状态，请检查网络后重试。</p>
    <button type="button" className="button button-primary" onClick={() => void refresh()}>重试</button>
  </div></main>;
  if (!loading && !user && guestContent) return guestContent;

  if (loading || (requireAuth && !user)) {
    return <div className="loading-screen" role="status">
      <div><BrandMark /><p><span className="loading-orbit" />正在准备你的音乐日记…</p></div>
    </div>;
  }

  return (
    <main className="app-root">
      <div className={user ? "app-shell app-shell--signed-in" : "app-shell"}>
        <header className="topbar">
          <Link href="/" className="brand-mark" aria-label="Meloday 首页"><BrandMark /></Link>
          {/* Static sound-wave mark, top right. Decorative only — the same twelve
              bars appear on every frame of the redesign. */}
          <Image className="topbar-wave" width={111} height={33} unoptimized src="/brand/wave-static.svg" alt="" aria-hidden="true" />
        </header>
        <section key={user?.id ?? "guest"} className="app-content">{children}</section>
        {user && <BottomNav page={page} />}
      </div>
    </main>
  );
}
