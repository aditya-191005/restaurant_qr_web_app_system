"use client";

import { Check, Copy, QrCode, X } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type MouseEvent,
} from "react";
import { cn } from "@/lib/cn";
import {
  buildCustomerTableQrUrl,
  copyTextToClipboard,
  normalizeQrCodeId,
  resolvePublicOrigin,
} from "@/lib/qr/table-qr";
import { miseToast } from "@/lib/ui/toast-store";

const noopSubscribe = () => () => {};

function getClientOrigin(): string {
  return resolvePublicOrigin();
}

function getServerOrigin(): string {
  return resolvePublicOrigin({ origin: "" });
}

/**
 * Resolves the canonical customer entry URL for a persisted `qrCodeId`
 * without causing SSR/client hydration mismatches.
 */
export function useCustomerTableQrUrl(
  qrCodeId: string | null | undefined,
): string | null {
  const origin = useSyncExternalStore(
    noopSubscribe,
    getClientOrigin,
    getServerOrigin,
  );
  return buildCustomerTableQrUrl(qrCodeId, { origin });
}

interface CopyUrlButtonProps {
  url: string;
  tableNumber: string;
  className?: string;
}

function CopyUrlButton({ url, tableNumber, className }: CopyUrlButtonProps) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const handleCopy = async (e: MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    const ok = await copyTextToClipboard(url);
    if (ok) {
      setCopied(true);
      miseToast.success(`Copied QR link for ${tableNumber}`);
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
      timerRef.current = window.setTimeout(() => {
        setCopied(false);
      }, 1800);
    } else {
      miseToast.error("Unable to copy QR link. Please copy it manually.");
    }
  };

  return (
    <button
      type="button"
      onClick={(e) => void handleCopy(e)}
      aria-label={`Copy QR link for ${tableNumber}`}
      title="Copy customer QR link"
      className={cn(
        "inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-border bg-section text-muted transition hover:border-primary/50 hover:text-ink focus:outline-none focus:ring-2 focus:ring-primary/40",
        copied && "border-emerald-500/40 bg-emerald-500/10 text-emerald-500",
        className,
      )}
    >
      {copied ? (
        <Check className="h-3.5 w-3.5" aria-hidden="true" />
      ) : (
        <Copy className="h-3.5 w-3.5" aria-hidden="true" />
      )}
    </button>
  );
}

interface TableQrCodeCellProps {
  qrCodeId: string | null | undefined;
  tableNumber: string;
}

/**
 * Admin Table Management QR cell: renders a compact QR trigger button that opens
 * a small modal displaying the scannable QR code, customer entry URL, and copy action.
 */
export function TableQrCodeCell({
  qrCodeId,
  tableNumber,
}: TableQrCodeCellProps) {
  const [open, setOpen] = useState(false);
  const normalizedId = normalizeQrCodeId(qrCodeId);
  const url = useCustomerTableQrUrl(normalizedId);

  useEffect(() => {
    if (!open) return;

    const handleKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  if (!normalizedId || !url) {
    return (
      <div className="inline-flex items-center gap-2 rounded-lg border border-dashed border-border bg-section/60 px-2.5 py-1.5 text-[11px] text-muted">
        <QrCode className="h-4 w-4 shrink-0 opacity-60" aria-hidden="true" />
        <span>QR unavailable</span>
      </div>
    );
  }

  return (
    <div onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen(true);
        }}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`View QR code for ${tableNumber}`}
        title={`View & copy QR code for ${tableNumber}`}
        className="group inline-flex h-8 items-center gap-2 rounded-lg border border-border bg-section px-2 py-1 text-[11px] font-medium text-ink transition hover:border-primary/50 focus:outline-none focus:ring-2 focus:ring-primary/40"
      >
        <span className="inline-flex rounded bg-white p-0.5 shadow-2xs">
          <QRCodeSVG
            value={url}
            size={20}
            level="M"
            bgColor="#FFFFFF"
            fgColor="#0F1115"
            aria-hidden="true"
          />
        </span>
        <span>View QR</span>
      </button>

      {open ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
          onClick={() => setOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`${tableNumber} QR Code`}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xs rounded-2xl border border-border bg-card p-5 shadow-2xl"
          >
            <div className="mb-4 flex items-center justify-between gap-2">
              <h3 className="font-heading text-base font-bold text-ink">
                {tableNumber} QR Code
              </h3>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close QR modal"
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-border bg-bg text-muted transition hover:text-ink"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="flex flex-col items-center gap-3.5">
              <div className="rounded-xl border border-border bg-white p-2.5 shadow-xs">
                <QRCodeSVG
                  value={url}
                  size={160}
                  level="M"
                  bgColor="#FFFFFF"
                  fgColor="#0F1115"
                  title={`QR code for ${tableNumber}`}
                />
              </div>

              <div className="flex w-full items-center gap-1.5 rounded-xl border border-border bg-bg px-3 py-2">
                <span
                  title={url}
                  className="min-w-0 flex-1 truncate font-mono text-[11px] text-ink select-all"
                >
                  {url}
                </span>
                <CopyUrlButton url={url} tableNumber={tableNumber} />
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

interface TableQrHeaderPopoverProps {
  qrCodeId: string | null | undefined;
  tableNumber: string;
}

/**
 * Reception Table Details header QR control: displays a compact QR preview
 * between the table name and close button, with a popover showing the
 * larger scannable QR, customer URL below, and copy button.
 */
export function TableQrHeaderPopover({
  qrCodeId,
  tableNumber,
}: TableQrHeaderPopoverProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const normalizedId = normalizeQrCodeId(qrCodeId);
  const url = useCustomerTableQrUrl(normalizedId);

  useEffect(() => {
    if (!open) return;

    const handleKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
      }
    };

    const handlePointerDown = (e: PointerEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("pointerdown", handlePointerDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("pointerdown", handlePointerDown);
    };
  }, [open]);

  if (!normalizedId || !url) {
    return (
      <span
        title="QR code unavailable for this table"
        className="inline-flex items-center gap-1 rounded-lg border border-dashed border-border bg-bg px-2 py-1 text-[10px] font-medium text-muted"
      >
        <QrCode className="h-3.5 w-3.5 opacity-60" aria-hidden="true" />
        <span>No QR</span>
      </span>
    );
  }

  return (
    <div ref={containerRef} className="relative shrink-0">
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen((prev) => !prev);
        }}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={`View QR code for ${tableNumber}`}
        title="View & copy table QR code"
        className={cn(
          "group flex items-center gap-1.5 rounded-lg border border-border bg-bg p-1 pr-2 transition hover:border-primary/50 focus:outline-none focus:ring-2 focus:ring-primary/40",
          open && "border-primary/60 ring-2 ring-primary/20",
        )}
      >
        <span className="inline-flex rounded bg-white p-0.5 shadow-2xs">
          <QRCodeSVG
            value={url}
            size={28}
            level="M"
            bgColor="#FFFFFF"
            fgColor="#0F1115"
            aria-hidden="true"
          />
        </span>
        <span className="text-[10px] font-semibold text-muted transition-colors group-hover:text-ink">
          QR
        </span>
      </button>

      {open ? (
        <div
          role="dialog"
          aria-label={`${tableNumber} QR Code`}
          onClick={(e) => e.stopPropagation()}
          className="absolute top-full right-0 z-50 mt-2 w-64 rounded-2xl border border-border bg-card p-3.5 shadow-2xl"
        >
          <div className="flex flex-col items-center gap-2.5">
            <div className="rounded-xl border border-border bg-white p-2 shadow-xs">
              <QRCodeSVG
                value={url}
                size={136}
                level="M"
                bgColor="#FFFFFF"
                fgColor="#0F1115"
                title={`QR code for ${tableNumber}`}
              />
            </div>

            <div className="flex w-full items-center gap-1.5 rounded-xl border border-border bg-bg px-2.5 py-1.5">
              <span
                title={url}
                className="min-w-0 flex-1 truncate font-mono text-[11px] text-ink select-all"
              >
                {url}
              </span>
              <CopyUrlButton url={url} tableNumber={tableNumber} />
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
