"use client";

import { Loader2 } from "lucide-react";
import { motion } from "motion/react";
import { cn } from "@/lib/cn";
import { EASE_OUT_EXPO, SPRING_SNAPPY } from "@/lib/motion";

export type LoginButtonVisualState =
  "idle" | "loading" | "error-locked" | "blocked" | "success";

interface LoginButtonProps {
  state: LoginButtonVisualState;
  disabled?: boolean;
  lockedCountdownSeconds?: number;
}

/**
 * Animated Lock-to-Unlock SVG icon matching Lucide stroke aesthetics.
 */
function AnimatedLockGlyph({ unlocked }: { unlocked: boolean }) {
  return (
    <svg
      width="17"
      height="17"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="shrink-0 overflow-visible"
    >
      {/* Shackle lifts and opens smoothly when unlocked */}
      <motion.path
        d="M7 11V7a5 5 0 0 1 10 0v4"
        initial={false}
        animate={
          unlocked
            ? {
                y: -2.2,
                rotate: -26,
                x: -1.2,
              }
            : {
                y: 0,
                rotate: 0,
                x: 0,
              }
        }
        style={{ transformOrigin: "7px 11px" }}
        transition={{ duration: 0.42, ease: EASE_OUT_EXPO }}
      />
      <rect width="18" height="11" x="3" y="11" rx="2" ry="2" />
      <motion.circle
        cx="12"
        cy="16.5"
        r="1"
        fill="currentColor"
        stroke="none"
        initial={false}
        animate={unlocked ? { scale: 1.2 } : { scale: 1 }}
        transition={{ duration: 0.25 }}
      />
    </svg>
  );
}

function formatCountdown(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

/**
 * Staff Login submit button with deliberate idle, loading, red locked, blocked,
 * and green-glowing unlocked states.
 */
export function LoginButton({
  state,
  disabled = false,
  lockedCountdownSeconds = 0,
}: LoginButtonProps) {
  const isBlocked = state === "blocked";
  const isLoading = state === "loading";
  const isErrorLocked = state === "error-locked";
  const isSuccess = state === "success";

  const isInteractionDisabled = disabled || isLoading || isBlocked || isSuccess;

  const label = (() => {
    switch (state) {
      case "loading":
        return "Verifying…";
      case "error-locked":
        return "Locked — Try Again";
      case "blocked":
        return `Account Locked (${formatCountdown(lockedCountdownSeconds)})`;
      case "success":
        return "Unlocked";
      case "idle":
      default:
        return "Sign In";
    }
  })();

  return (
    <motion.button
      type="submit"
      disabled={isInteractionDisabled}
      whileHover={isInteractionDisabled ? undefined : { y: -1 }}
      whileTap={isInteractionDisabled ? undefined : { scale: 0.985 }}
      transition={SPRING_SNAPPY}
      className={cn(
        "relative inline-flex h-12 w-full items-center justify-center gap-2.5 rounded-xl px-5 text-sm font-semibold tracking-[-0.01em] text-white transition-[background-color,border-color,box-shadow,opacity] duration-300 focus-visible:outline-2 focus-visible:outline-offset-2",
        isSuccess
          ? "border border-success bg-success focus-visible:outline-success"
          : isErrorLocked || isBlocked
            ? "border border-error bg-error focus-visible:outline-error"
            : "border border-transparent bg-primary hover:bg-primary-hover focus-visible:outline-primary",
        isBlocked && "cursor-not-allowed opacity-90",
        isLoading && "cursor-wait opacity-90",
      )}
      style={{
        boxShadow: isSuccess
          ? "0 0 26px var(--restro-success-glow), 0 8px 20px -8px var(--restro-success-glow)"
          : isErrorLocked || isBlocked
            ? "0 0 20px var(--restro-error-glow), 0 8px 18px -8px var(--restro-error-glow)"
            : "0 10px 22px -10px color-mix(in srgb, var(--restro-primary) 55%, transparent)",
      }}
    >
      {isLoading ? (
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
      ) : (
        <AnimatedLockGlyph unlocked={isSuccess} />
      )}
      <span>{label}</span>
    </motion.button>
  );
}
