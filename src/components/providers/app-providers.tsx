"use client";

import { MotionConfig } from "motion/react";
import type { ReactNode } from "react";
import { ThemeProvider } from "@/components/providers/theme-provider";
import { MiseToaster } from "@/components/ui/mise-toaster";

/**
 * Root client provider boundary wrapping theme management, global toasts, and Motion accessibility config.
 */
export function AppProviders({ children }: { children: ReactNode }) {
  return (
    <MotionConfig reducedMotion="user">
      <ThemeProvider>
        <MiseToaster />
        {children}
      </ThemeProvider>
    </MotionConfig>
  );
}
