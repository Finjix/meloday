"use client";

import { useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";
import { useDialogFocus } from "@/lib/use-dialog-focus";
import { AppIcon } from "./AppIcon";

const products = [
  { name: "30 篇", price: "9元" },
  { name: "90 篇", price: "24元" },
  { name: "180 篇", price: "39元" },
  { name: "360 篇", price: "69元" },
  { name: "音乐和封面下载", price: "9元" },
  { name: "无限容量", price: "99元" },
];

export function PurchaseDialog({ onClose }: { onClose: () => void }) {
  const titleId = useId();
  const panelRef = useRef<HTMLElement>(null);

  useDialogFocus(true, panelRef);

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
    <section ref={panelRef} className="purchase-dialog" onClick={(event) => event.stopPropagation()}>
      <button type="button" className="shared-diary-close" onClick={onClose} aria-label="关闭扩容方案"><AppIcon name="close" /></button>
      <h2 id={titleId}>日记扩容</h2>
      <p>以下方案暂未开放购买。</p>
      <div className="purchase-products">{products.map((product) => <article className="purchase-product" key={product.name}><h3>{product.name}</h3><strong>{product.price}</strong></article>)}</div>
    </section>
  </div>, document.body);
}
