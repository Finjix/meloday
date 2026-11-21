"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { rememberHomeReturn } from "@/lib/client";
import { AppIcon } from "./AppIcon";

const items = [
  { href: "/", label: "今天", icon: "calendar" },
  { href: "/diary", label: "日记本", icon: "diary" },
  { href: "/community", label: "分享", icon: "share" },
  { href: "/mine", label: "我的", icon: "profile" },
] as const;

export function BottomNav() {
  const pathname = usePathname();
  return <nav className="bottom-nav" aria-label="主导航">
    {items.map((item) => {
      const active = pathname === item.href || (item.href !== "/" && pathname.startsWith(item.href + "/"));
      return <Link key={item.href} href={item.href} onClick={() => { if (pathname !== item.href) rememberHomeReturn(); }}
        className={active ? "nav-item active" : "nav-item"} aria-current={active ? "page" : undefined}>
        <span className="nav-icon"><AppIcon name={item.icon} /></span>
        <span className="nav-label">{item.label}</span>
      </Link>;
    })}
  </nav>;
}
