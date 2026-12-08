import Link from "next/link";
import { BrandMark } from "./AppIcon";
import { AudioPlayer } from "./AudioPlayer";

export function Welcome() {
  return <main className="auth-page"><section className="auth-card welcome-card">
    <div className="auth-decoration"><BrandMark /></div>
    <h1>把今天写成音乐日记</h1>
    <figure className="welcome-sample">
      <figcaption><small>音乐日记示例</small><h2>雨停后的回家路</h2></figcaption>
      <p>拐过街角时雨刚好停了。我收起伞，多走了一站路，听鞋底踩过水洼的声音。</p>
      <AudioPlayer src="/samples/after-rain.mp3" cover="/brand/cover-fallback.webp" coverAlt="" />
    </figure>
    <div className="welcome-actions">
      <Link className="button button-primary" href="/register">创建我的免费日记本</Link>
      <Link className="button button-ghost" href="/login">登录</Link>
    </div>
    <p className="auth-switch"><Link href="/community">逛逛圈子</Link></p>
  </section></main>;
}
