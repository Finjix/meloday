"use client";

import Image from "next/image";
import { useState } from "react";

/**
 * Album art set into the middle of a vinyl platter.
 * Hides itself when the image is missing or degenerate (for example the
 * 1×1 placeholder produced by the fake provider), so the platter's own
 * label shows through instead of a blank disc.
 */
export function VinylArt({ src, alt = "" }: { src: string | null | undefined; alt?: string }) {
  const [unusable, setUnusable] = useState(false);
  if (!src || unusable) return null;
  return (
    <span className="vinyl-art">
      <Image
        src={src}
        alt={alt}
        fill
        sizes="120px"
        unoptimized
        onLoad={(event) => { if (event.currentTarget.naturalWidth <= 8) setUnusable(true); }}
        onError={() => setUnusable(true)}
      />
    </span>
  );
}
