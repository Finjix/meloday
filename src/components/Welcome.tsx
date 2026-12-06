import Link from "next/link";
import { BrandMark } from "./AppIcon";
import { AudioPlayer } from "./AudioPlayer";

export function Welcome() {
  return <main className="auth-page"><section className="auth-card welcome-card">
    <div className="auth-decoration"><BrandMark /></div>
    <h1>把今天写成音乐日记</h1>
    <p className="auth-intro">记下一个片段，或者和 Meloday 聊几句。它会根据你的故事创作音乐和封面。存入日记本的作品默认私密。</p>
    <figure className="welcome-sample">
      <figcaption><small>音乐日记示例</small><h2>雨停后的回家路</h2></figcaption>
      <p>拐过街角时雨刚好停了。我收起伞，多走了一站路，听鞋底踩过水洼的声音。</p>
      <AudioPlayer src="/samples/after-rain.mp3" cover="/brand/cover-fallback.webp" coverAlt="" />
    </figure>
    <div className="welcome-actions">
      <Link className="button button-primary" href="/register">创建我的免费日记本</Link>
      <Link className="button button-ghost" href="/login">已有账号，登录</Link>
    </div>
    <p className="auth-switch"><Link href="/community">听听社区的公开日记</Link></p>
  </section></main>;
}
