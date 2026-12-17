"use client";

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import { THEME_STORAGE_KEY, type Theme } from "@/lib/theme";

export type { Theme };
export { THEME_STORAGE_KEY };

interface ThemeOrigin {
  x: number;
  y: number;
}

interface ThemeContextValue {
  theme: Theme;
  isHydrated: boolean;
  setTheme: (nextTheme: Theme, origin?: ThemeOrigin) => void;
  toggleTheme: (origin?: ThemeOrigin) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

const listeners = new Set<() => void>();

function notifyThemeListeners(): void {
  listeners.forEach((listener) => listener());
}

function applyThemeToDocument(nextTheme: Theme): void {
  const root = document.documentElement;
  root.classList.toggle("dark", nextTheme === "dark");
  root.style.colorScheme = nextTheme;
}

function subscribeTheme(listener: () => void): () => void {
  listeners.add(listener);

  if (typeof window === "undefined") {
    return () => {
      listeners.delete(listener);
    };
  }

  const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
  const handleSystemChange = (event: MediaQueryListEvent) => {
    if (!window.localStorage.getItem(THEME_STORAGE_KEY)) {
      applyThemeToDocument(event.matches ? "dark" : "light");
      notifyThemeListeners();
    }
  };

  const handleStorageChange = (event: StorageEvent) => {
    if (
      event.key === THEME_STORAGE_KEY &&
      (event.newValue === "light" || event.newValue === "dark")
    ) {
      applyThemeToDocument(event.newValue);
      notifyThemeListeners();
    }
  };

  mediaQuery.addEventListener("change", handleSystemChange);
  window.addEventListener("storage", handleStorageChange);

  return () => {
    listeners.delete(listener);
    mediaQuery.removeEventListener("change", handleSystemChange);
    window.removeEventListener("storage", handleStorageChange);
  };
}

function getThemeSnapshot(): Theme {
  if (typeof document === "undefined") {
    return "light";
  }
  return document.documentElement.classList.contains("dark") ? "dark" : "light";
}

function getServerThemeSnapshot(): Theme {
  return "light";
}

const emptySubscribe = () => () => {};

export function ThemeProvider({ children }: { children: ReactNode }) {
  const theme = useSyncExternalStore(
    subscribeTheme,
    getThemeSnapshot,
    getServerThemeSnapshot,
  );
  const isHydrated = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false,
  );

  const setTheme = useCallback((nextTheme: Theme, origin?: ThemeOrigin) => {
    if (typeof window === "undefined") {
      return;
    }

    if (getThemeSnapshot() === nextTheme) {
      return;
    }

    const root = document.documentElement;
    const prefersReducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;

    const commitTheme = () => {
      window.localStorage.setItem(THEME_STORAGE_KEY, nextTheme);
      applyThemeToDocument(nextTheme);
      notifyThemeListeners();
    };

    const docWithViewTransition = document as Document & {
      startViewTransition?: (callback: () => void) => {
        finished: Promise<void>;
      };
    };

    if (
      !prefersReducedMotion &&
      typeof docWithViewTransition.startViewTransition === "function"
    ) {
      const x = origin?.x ?? window.innerWidth / 2;
      const y = origin?.y ?? window.innerHeight / 2;
      const maxRadius = Math.hypot(
        Math.max(x, window.innerWidth - x),
        Math.max(y, window.innerHeight - y),
      );

      root.style.setProperty("--theme-reveal-x", `${x}px`);
      root.style.setProperty("--theme-reveal-y", `${y}px`);
      root.style.setProperty("--theme-reveal-radius", `${maxRadius}px`);
      root.classList.add("theme-transitioning");

      try {
        const transition = docWithViewTransition.startViewTransition(() => {
          flushSync(() => {
            commitTheme();
          });
        });

        transition.finished
          .catch(() => {
            // Ignore aborted transitions on rapid successive clicks
          })
          .finally(() => {
            root.classList.remove("theme-transitioning");
          });
        return;
      } catch {
        root.classList.remove("theme-transitioning");
      }
    }

    commitTheme();
  }, []);

  const toggleTheme = useCallback(
    (origin?: ThemeOrigin) => {
      setTheme(getThemeSnapshot() === "dark" ? "light" : "dark", origin);
    },
    [setTheme],
  );

  const value = useMemo<ThemeContextValue>(
    () => ({
      theme,
      isHydrated,
      setTheme,
      toggleTheme,
    }),
    [theme, isHydrated, setTheme, toggleTheme],
  );

  return (
    <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
  );
}

export function useTheme(): ThemeContextValue {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error("useTheme must be used within a ThemeProvider");
  }
  return context;
}
