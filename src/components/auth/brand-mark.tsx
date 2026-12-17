import { cn } from "@/lib/cn";

interface BrandMarkProps {
  className?: string;
}

/**
 * #Restro brand emblem pairing approved primary and secondary accents.
 */
export function BrandMark({ className }: BrandMarkProps) {
  return (
    <div
      className={cn("inline-flex items-center gap-3 select-none", className)}
    >
      <span className="relative flex h-10 w-10 items-center justify-center rounded-xl border border-border bg-section shadow-sm">
        <svg
          width="22"
          height="22"
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M4.5 16.5H19.5"
            stroke="var(--restro-secondary)"
            strokeWidth="1.9"
            strokeLinecap="round"
          />
          <path
            d="M6 16.5C6 11.8 8.7 8.5 12 8.5C15.3 8.5 18 11.8 18 16.5"
            stroke="var(--restro-primary)"
            strokeWidth="1.9"
            strokeLinecap="round"
          />
          <circle cx="12" cy="5.75" r="1.4" fill="var(--restro-secondary)" />
        </svg>
      </span>
      <span className="font-heading text-xl font-semibold tracking-[-0.02em] text-ink">
        Restro
      </span>
    </div>
  );
}
