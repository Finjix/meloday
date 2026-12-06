"use client";

import { useEffect, type RefObject } from "react";

const FOCUSABLE = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type=hidden])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

/**
 * Focus management for portalled modals.
 *
 * A native <dialog> gets focus moved inside, Tab trapped and focus handed back
 * on close from the browser. A portalled div with `aria-modal` gets none of
 * that, so keyboard users end up tabbing through the page behind the backdrop
 * and screen readers never enter the dialog. This adds the three behaviours.
 *
 * Skipped while a native <dialog> is open: it owns focus then, and two traps
 * fighting over Tab would bounce focus between them.
 */
export function useDialogFocus(open: boolean, container: RefObject<HTMLElement | null>) {
  useEffect(() => {
    if (!open) return;
    const root = container.current;
    if (!root) return;

    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const nativeModalOpen = () => document.querySelector("dialog[open]") !== null;
    const focusables = () => Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE))
      .filter((element) => element.getClientRects().length > 0);

    if (!root.hasAttribute("tabindex")) root.setAttribute("tabindex", "-1");
    (focusables()[0] ?? root).focus({ preventScroll: true });

    const trapTab = (event: KeyboardEvent) => {
      if (event.key !== "Tab" || nativeModalOpen()) return;
      const items = focusables();
      if (items.length === 0) { event.preventDefault(); root.focus({ preventScroll: true }); return; }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      const outside = !(active instanceof Node) || !root.contains(active);
      if (event.shiftKey && (active === first || outside)) { event.preventDefault(); last.focus({ preventScroll: true }); }
      else if (!event.shiftKey && (active === last || outside)) { event.preventDefault(); first.focus({ preventScroll: true }); }
    };

    document.addEventListener("keydown", trapTab);
    return () => {
      document.removeEventListener("keydown", trapTab);
      // The opener can disappear while the dialog is up (a deleted card, a
      // re-rendered list); only hand focus back if it is still in the document.
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, [open, container]);
}
