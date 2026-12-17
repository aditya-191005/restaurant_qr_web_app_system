"use client";

import { Moon, Sun } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import type { MouseEvent } from "react";
import { useTheme } from "@/components/providers/theme-provider";
import { cn } from "@/lib/cn";
import { SPRING_SNAPPY } from "@/lib/motion";

export interface ThemeToggleProps {
  className?: string;
  iconOnly?: boolean;
}

/**
 * Theme switcher that anchors the circular expanding reveal to the pointer origin.
 */
export function ThemeToggle({ className, iconOnly = false }: ThemeToggleProps) {
  const { theme, isHydrated, toggleTheme } = useTheme();
  const isDark = isHydrated && theme === "dark";

  const handleToggle = (event: MouseEvent<HTMLButtonElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const hasPointer = event.clientX !== 0 || event.clientY !== 0;

    toggleTheme({
      x: hasPointer ? event.clientX : rect.left + rect.width / 2,
      y: hasPointer ? event.clientY : rect.top + rect.height / 2,
    });
  };

  return (
    <motion.button
      type="button"
      onClick={handleToggle}
      whileHover={{ scale: 1.03 }}
      whileTap={{ scale: 0.96 }}
      transition={SPRING_SNAPPY}
      aria-label={isDark ? "Switch to light theme" : "Switch to dark theme"}
      aria-pressed={isDark}
      className={cn(
        "inline-flex shrink-0 items-center justify-center whitespace-nowrap rounded-full border border-border bg-card text-xs font-medium text-ink shadow-sm transition-colors duration-200 hover:border-border-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
        iconOnly ? "h-9 w-9 p-0" : "h-10 gap-2 px-3.5",
        className,
      )}
    >
      <span className="relative flex h-5 w-5 items-center justify-center rounded-full bg-primary/12 text-primary">
        <AnimatePresence mode="wait" initial={false}>
          {!isHydrated ? (
            <span key="placeholder" className="h-3.5 w-3.5" />
          ) : isDark ? (
            <motion.span
              key="moon"
              initial={{ opacity: 0, rotate: -45, scale: 0.7 }}
              animate={{ opacity: 1, rotate: 0, scale: 1 }}
              exit={{ opacity: 0, rotate: 45, scale: 0.7 }}
              transition={{ duration: 0.18 }}
              className="flex items-center justify-center"
            >
              <Moon className="h-3.5 w-3.5" aria-hidden="true" />
            </motion.span>
          ) : (
            <motion.span
              key="sun"
              initial={{ opacity: 0, rotate: 45, scale: 0.7 }}
              animate={{ opacity: 1, rotate: 0, scale: 1 }}
              exit={{ opacity: 0, rotate: -45, scale: 0.7 }}
              transition={{ duration: 0.18 }}
              className="flex items-center justify-center"
            >
              <Sun className="h-3.5 w-3.5" aria-hidden="true" />
            </motion.span>
          )}
        </AnimatePresence>
      </span>
      {!iconOnly ? (
        <span className="tracking-wide text-muted">
          {!isHydrated ? "Theme" : isDark ? "Dark" : "Light"}
        </span>
      ) : null}
    </motion.button>
  );
}
