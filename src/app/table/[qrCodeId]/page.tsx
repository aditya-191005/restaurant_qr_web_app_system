import { Suspense } from "react";
import { QrEntryClient } from "@/components/customer/qr-entry-client";

async function TableQrEntryLoader({
  params,
  searchParams,
}: {
  params: Promise<{ qrCodeId: string }>;
  searchParams: Promise<{ r?: string; b?: string }>;
}) {
  const { qrCodeId } = await params;
  const query = await searchParams;

  return (
    <QrEntryClient
      qrCodeId={decodeURIComponent(qrCodeId)}
      restaurantId={query.r}
      branchId={query.b}
    />
  );
}

export default function TableQrEntryPage({
  params,
  searchParams,
}: {
  params: Promise<{ qrCodeId: string }>;
  searchParams: Promise<{ r?: string; b?: string }>;
}) {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-dvh items-center justify-center bg-bg text-xs text-muted">
          Connecting to your table...
        </div>
      }
    >
      <TableQrEntryLoader params={params} searchParams={searchParams} />
    </Suspense>
  );
}
