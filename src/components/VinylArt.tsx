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
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  if (!src || src === failedSrc) return null;
  return (
    <span className="vinyl-art">
      <Image
        src={src}
        alt={alt}
        fill
        sizes="120px"
        unoptimized
        onLoad={(event) => { if (event.currentTarget.naturalWidth <= 8) setFailedSrc(src); }}
        onError={() => setFailedSrc(src)}
      />
    </span>
  );
}
