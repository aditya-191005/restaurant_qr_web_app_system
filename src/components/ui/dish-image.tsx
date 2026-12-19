"use client";

import { UtensilsCrossed } from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/cn";

interface DishImageProps {
  src?: string | null;
  alt: string;
  fit?: "cover" | "contain";
  className?: string;
}

/**
 * Responsive dish image container with consistent aspect ratio, overflow clipping,
 * object-fit control, and graceful fallback when an image fails to load.
 */
export function DishImage({
  src,
  alt,
  fit = "contain",
  className,
}: DishImageProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const trimmed = typeof src === "string" ? src.trim() : "";

  if (!trimmed) {
    return null;
  }

  const isBroken = failedSrc === trimmed;

  return (
    <div
      className={cn(
        "relative w-full overflow-hidden bg-section aspect-[16/10]",
        className,
      )}
    >
      {isBroken ? (
        <div className="flex h-full w-full flex-col items-center justify-center gap-1 text-muted">
          <UtensilsCrossed className="h-5 w-5 opacity-50" aria-hidden="true" />
          <span className="text-[11px] font-medium">Image unavailable</span>
        </div>
      ) : (
        /* eslint-disable-next-line @next/next/no-img-element */
        <img
          src={trimmed}
          alt={alt}
          loading="lazy"
          decoding="async"
          onError={() => setFailedSrc(trimmed)}
          className={cn(
            "block h-full w-full object-center",
            fit === "contain" ? "object-contain p-1.5" : "object-cover",
          )}
        />
      )}
    </div>
  );
}
