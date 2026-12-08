"use client";

import Link from "next/link";
import { AppIcon } from "./AppIcon";

const items = [
  { href: "/", label: "今天", icon: "calendar" },
  { href: "/diary", label: "日记本", icon: "diary" },
  { href: "/community", label: "圈子", icon: "circle" },
  { href: "/mine", label: "我的", icon: "profile" },
] as const;

export type NavPage = typeof items[number]["href"];

export function BottomNav({ page }: { page: NavPage }) {
  return <nav className="bottom-nav" aria-label="主导航">
    {items.map((item) => {
      const active = page === item.href;
      return <Link key={item.href} href={item.href}
        className={active ? "nav-item active" : "nav-item"} aria-current={active ? "page" : undefined}>
        <span className="nav-icon"><AppIcon name={item.icon} /></span>
        <span className="nav-label">{item.label}</span>
      </Link>;
    })}
  </nav>;
}
