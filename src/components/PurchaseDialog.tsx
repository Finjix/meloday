"use client";

import { useEffect, useId } from "react";
import { createPortal } from "react-dom";
import { AppIcon } from "./AppIcon";

const products = [
  { name: "30篇", price: "9元", description: "增加 30 篇日记容量" },
  { name: "90篇", price: "24元", description: "增加 90 篇日记容量" },
  { name: "180篇", price: "39元", description: "增加 180 篇日记容量" },
  { name: "360篇", price: "69元", description: "增加 360 篇日记容量" },
  { name: "解锁音乐和图片下载", price: "9元", description: "保存喜欢的旋律与封面" },
  { name: "无限", price: "99元", description: "不再受日记容量限制" },
];

export function PurchaseDialog({ onClose }: { onClose: () => void }) {
  const titleId = useId();

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [onClose]);

  return createPortal(<div className="purchase-backdrop" role="dialog" aria-modal="true" aria-labelledby={titleId} onClick={onClose}>
    <section className="purchase-dialog" onClick={(event) => event.stopPropagation()}>
      <button type="button" className="shared-diary-close" onClick={onClose} aria-label="关闭扩容方案"><AppIcon name="close" /></button>
      <h2 id={titleId}>日记扩容</h2><p>购买暂未开放。</p>
      <div className="purchase-products">{products.map((product) => <article className="purchase-product" key={product.name}><h3>{product.name}</h3><strong>{product.price}</strong><p>{product.description}</p></article>)}</div>
    </section>
  </div>, document.body);
}
