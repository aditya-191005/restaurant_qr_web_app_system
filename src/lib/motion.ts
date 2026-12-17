import type { Transition, Variants } from "motion/react";

/**
 * Shared Motion curves, spring presets, and reusable animation variants.
 */
export const EASE_OUT_EXPO: [number, number, number, number] = [
  0.22, 1, 0.36, 1,
];

export const SPRING_SNAPPY: Transition = {
  type: "spring",
  stiffness: 420,
  damping: 32,
  mass: 0.85,
};

export const cardEntranceVariants: Variants = {
  hidden: { opacity: 0, y: 18, scale: 0.985 },
  visible: {
    opacity: 1,
    y: 0,
    scale: 1,
    transition: {
      duration: 0.52,
      ease: EASE_OUT_EXPO,
    },
  },
};

export const notificationVariants: Variants = {
  initial: { opacity: 0, y: -10, scale: 0.97 },
  animate: {
    opacity: 1,
    y: 0,
    scale: 1,
    transition: {
      duration: 0.28,
      ease: EASE_OUT_EXPO,
    },
  },
  exit: {
    opacity: 0,
    y: -8,
    scale: 0.97,
    transition: {
      duration: 0.18,
      ease: "easeIn",
    },
  },
};

export const fieldShakeAnimation = {
  x: [0, -7, 7, -5, 5, -2, 0],
  transition: { duration: 0.38, ease: "easeInOut" as const },
};
