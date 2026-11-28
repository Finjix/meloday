import Link from "next/link";
import { BrandMark } from "@/components/AppIcon";

export default function NotFound() {
  return <main className="auth-page"><section className="auth-card">
    <div className="auth-decoration"><BrandMark /></div>
    <h1>找不到这一页</h1>
    <p className="auth-intro">链接可能已失效，或页面已经移走。</p>
    <div className="welcome-actions">
      <Link className="button button-primary" href="/">返回首页</Link>
      <Link className="button button-ghost" href="/diary">打开日记本</Link>
    </div>
  </section></main>;
}
