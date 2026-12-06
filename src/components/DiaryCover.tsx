"use client";

import Image from "next/image";
import { useState } from "react";

/**
 * Rectangular cover image with a vinyl fallback.
 * The fake provider returns a 1×1 placeholder, and uploads can fail, so an
 * unusable image falls back to a record instead of a blank rectangle.
 */
export function DiaryCover({ src, alt = "", sizes = "(max-width: 700px) 100vw, 400px", className = "" }: {
  src: string | null | undefined;
  alt?: string;
  sizes?: string;
  className?: string;
}) {
  const [unusable, setUnusable] = useState(false);
  const classes = ["diary-cover", className].filter(Boolean).join(" ");
  if (!src || unusable) {
    return <div className={`${classes} diary-cover--fallback`}><div className="vinyl-disc"><div className="vinyl-platter" /></div></div>;
  }
  return (
    <div className={classes}>
      <Image
        src={src}
        alt={alt}
        fill
        sizes={sizes}
        unoptimized
        onLoad={(event) => { if (event.currentTarget.naturalWidth <= 8) setUnusable(true); }}
        onError={() => setUnusable(true)}
      />
    </div>
  );
}
