"use client";

import { AlertCircle, Loader2, QrCode, RefreshCw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { BrandMark } from "@/components/auth/brand-mark";
import { ThemeToggle } from "@/components/ui/theme-toggle";

interface QrEntryClientProps {
  qrCodeId: string;
  restaurantId?: string;
  branchId?: string;
}

export function QrEntryClient({
  qrCodeId,
  restaurantId,
  branchId,
}: QrEntryClientProps) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    fetch("/api/customer/qr-session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        qrCodeId,
        ...(restaurantId ? { restaurantId } : {}),
        ...(branchId ? { branchId } : {}),
      }),
    })
      .then(async (res) => {
        const body = (await res.json()) as {
          authenticated?: boolean;
          error?: string;
        };
        if (!res.ok || !body.authenticated) {
          throw new Error(
            body.error ?? "Unable to connect to this table session.",
          );
        }
        if (!active) return;
        router.replace("/menu");
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(
          err instanceof Error
            ? err.message
            : "Unable to connect to this table session.",
        );
      });

    return () => {
      active = false;
    };
  }, [qrCodeId, restaurantId, branchId, attempt, router]);

  return (
    <div className="flex min-h-dvh flex-col bg-bg text-ink">
      <header className="flex items-center justify-between border-b border-border bg-section px-4 py-3 sm:px-6">
        <BrandMark />
        <ThemeToggle />
      </header>

      <main className="flex flex-1 items-center justify-center p-4">
        <div className="w-full max-w-sm rounded-2xl border border-border bg-card p-6 text-center shadow-lg">
          {error ? (
            <>
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-red-500/12 text-red-500">
                <AlertCircle className="h-6 w-6" />
              </div>
              <h1 className="mt-4 font-heading text-lg font-bold text-ink">
                Table Not Ready
              </h1>
              <p className="mt-2 text-xs leading-relaxed text-muted">{error}</p>
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setAttempt((a) => a + 1);
                }}
                className="mt-5 inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 text-xs font-semibold text-white transition hover:bg-primary/90"
              >
                <RefreshCw className="h-4 w-4" />
                Try Again
              </button>
            </>
          ) : (
            <>
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/12 text-primary">
                <QrCode className="h-6 w-6" />
              </div>
              <h1 className="mt-4 font-heading text-lg font-bold text-ink">
                Connecting to Your Table
              </h1>
              <p className="mt-2 text-xs text-muted">
                Verifying your table QR code and opening the live menu...
              </p>
              <div className="mt-5 flex justify-center">
                <Loader2 className="h-5 w-5 animate-spin text-primary" />
              </div>
            </>
          )}
        </div>
      </main>
    </div>
  );
}
