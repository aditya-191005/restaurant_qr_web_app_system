"use client";

import { Clock, Search, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { BrandMark } from "@/components/auth/brand-mark";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import { EASE_OUT_EXPO } from "@/lib/motion";

interface ReceptionHeaderProps {
  searchQuery: string;
  onChangeSearchQuery: (query: string) => void;
  operatingStatus: "open" | "busy";
}

export function ReceptionHeader({
  searchQuery,
  onChangeSearchQuery,
  operatingStatus,
}: ReceptionHeaderProps) {
  const [searchOpen, setSearchOpen] = useState(false);
  const [clockLabel, setClockLabel] = useState<string>("");
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const updateClock = () => {
      const now = new Date();
      setClockLabel(
        now.toLocaleString(undefined, {
          weekday: "short",
          month: "short",
          day: "numeric",
          hour: "2-digit",
          minute: "2-digit",
        }),
      );
    };
    updateClock();
    const id = window.setInterval(updateClock, 30000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (searchOpen) {
      searchInputRef.current?.focus();
    }
  }, [searchOpen]);

  return (
    <header className="sticky top-0 z-30 border-b border-border bg-section/95 backdrop-blur-md">
      <div className="mx-auto flex max-w-[1600px] items-center justify-between gap-3 px-4 py-3 sm:px-6">
        {/* Left: Brand + Live Operating Status + Current Date & Time */}
        <div className="flex items-center gap-3 sm:gap-4">
          <BrandMark />

          <div className="hidden h-5 w-px bg-border sm:block" />

          <div className="hidden items-center gap-2 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-1 text-xs font-medium text-emerald-600 dark:text-emerald-400 sm:inline-flex">
            <span className="relative flex h-2 w-2">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-500 opacity-70" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
            </span>
            <span>
              {operatingStatus === "open" ? "Service Open" : "Peak Service"}
            </span>
          </div>

          {clockLabel ? (
            <div className="hidden items-center gap-1.5 text-xs text-muted md:flex">
              <Clock className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="tabular-nums">{clockLabel}</span>
            </div>
          ) : null}
        </div>

        {/* Right: Expandable Search + Light/Dark Theme Toggle */}
        <div className="flex items-center gap-2.5">
          <div className="relative flex items-center">
            <AnimatePresence initial={false} mode="wait">
              {searchOpen || searchQuery ? (
                <motion.div
                  key="search-input"
                  initial={{ width: 38, opacity: 0.5 }}
                  animate={{ width: 220, opacity: 1 }}
                  exit={{ width: 38, opacity: 0.4 }}
                  transition={{ duration: 0.22, ease: EASE_OUT_EXPO }}
                  className="flex h-10 items-center overflow-hidden rounded-full border border-primary/60 bg-card px-3"
                >
                  <Search
                    className="mr-1.5 h-3.5 w-3.5 shrink-0 text-primary"
                    aria-hidden="true"
                  />
                  <input
                    ref={searchInputRef}
                    type="text"
                    value={searchQuery}
                    onChange={(e) => onChangeSearchQuery(e.target.value)}
                    placeholder="Search tables, guests…"
                    aria-label="Search tables and orders"
                    className="w-full min-w-0 bg-transparent text-xs text-ink placeholder:text-muted/70 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      onChangeSearchQuery("");
                      setSearchOpen(false);
                    }}
                    aria-label="Close search"
                    className="ml-1 rounded p-0.5 text-muted hover:text-ink"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </motion.div>
              ) : (
                <button
                  type="button"
                  onClick={() => setSearchOpen(true)}
                  aria-label="Search tables and orders"
                  className="flex h-10 w-10 items-center justify-center rounded-full border border-border bg-card text-muted transition-colors hover:border-border-strong hover:text-ink focus-visible:outline-2 focus-visible:outline-primary"
                >
                  <Search className="h-4 w-4" aria-hidden="true" />
                </button>
              )}
            </AnimatePresence>
          </div>

          <ThemeToggle />
        </div>
      </div>
    </header>
  );
}
