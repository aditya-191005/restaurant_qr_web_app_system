"use client";

import { motion } from "motion/react";

/**
 * Theme-adaptive ambient background providing subtle gradient lighting and depth
 * without noisy textures or distracting motion.
 */
export function AmbientBackground() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 overflow-hidden bg-bg"
    >
      {/* Soft radial depth layer anchored on #Restro section tone */}
      <div
        className="absolute inset-0 opacity-75 dark:opacity-95"
        style={{
          background:
            "radial-gradient(ellipse 85% 65% at 50% 45%, var(--restro-section) 0%, transparent 74%)",
        }}
      />

      {/* Primary ambient wash */}
      <motion.div
        initial={{ opacity: 0.42 }}
        animate={{
          opacity: [0.36, 0.54, 0.36],
          x: [0, 28, -14, 0],
          y: [0, -18, 14, 0],
        }}
        transition={{
          duration: 20,
          repeat: Infinity,
          ease: "easeInOut",
        }}
        className="absolute -top-44 left-[8%] h-[34rem] w-[34rem] rounded-full blur-[125px]"
        style={{
          background:
            "radial-gradient(circle, color-mix(in srgb, var(--restro-primary) 18%, transparent) 0%, transparent 72%)",
        }}
      />

      {/* Secondary warm amber wash */}
      <motion.div
        initial={{ opacity: 0.38 }}
        animate={{
          opacity: [0.32, 0.48, 0.32],
          x: [0, -24, 16, 0],
          y: [0, 20, -12, 0],
        }}
        transition={{
          duration: 24,
          repeat: Infinity,
          ease: "easeInOut",
        }}
        className="absolute -bottom-44 right-[8%] h-[36rem] w-[36rem] rounded-full blur-[130px]"
        style={{
          background:
            "radial-gradient(circle, color-mix(in srgb, var(--restro-secondary) 18%, transparent) 0%, transparent 72%)",
        }}
      />
    </div>
  );
}
