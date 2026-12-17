import assert from "node:assert/strict";
import test from "node:test";
import {
  buildCustomerTableQrUrl,
  copyTextToClipboard,
  normalizeQrCodeId,
  resolvePublicOrigin,
} from "./table-qr.ts";

test("normalizeQrCodeId trims valid ids and rejects empty values", () => {
  assert.equal(normalizeQrCodeId("  qr_tbl_101  "), "qr_tbl_101");
  assert.equal(normalizeQrCodeId(""), null);
  assert.equal(normalizeQrCodeId("   "), null);
  assert.equal(normalizeQrCodeId(null), null);
  assert.equal(normalizeQrCodeId(undefined), null);
});

test("buildCustomerTableQrUrl builds /table/[qrCodeId] with configured public base URL or runtime origin", () => {
  assert.equal(
    buildCustomerTableQrUrl("qr-t1-abc", {
      origin: "https://restro.example.com/",
    }),
    "https://restro.example.com/table/qr-t1-abc",
  );

  assert.equal(
    buildCustomerTableQrUrl("qr-t1-abc", {
      publicBaseUrl: "https://menu.mise.app///",
      origin: "http://localhost:3000",
    }),
    "https://menu.mise.app/table/qr-t1-abc",
  );

  // Relative fallback when no origin or configured public base URL exists
  assert.equal(
    buildCustomerTableQrUrl("qr-t1-abc", { origin: "", publicBaseUrl: "" }),
    "/table/qr-t1-abc",
  );
});

test("buildCustomerTableQrUrl returns null for missing qrCodeId and encodes safely", () => {
  assert.equal(
    buildCustomerTableQrUrl(undefined, { origin: "https://restro.example.com" }),
    null,
  );
  assert.equal(
    buildCustomerTableQrUrl("   ", { origin: "https://restro.example.com" }),
    null,
  );

  const url = buildCustomerTableQrUrl("qr table/1", {
    origin: "https://restro.example.com",
  });
  assert.equal(url, "https://restro.example.com/table/qr%20table%2F1");
});

test("resolvePublicOrigin returns empty string when neither env nor runtime origin is available", () => {
  assert.equal(resolvePublicOrigin({ origin: "", publicBaseUrl: "" }), "");
});

test("copyTextToClipboard uses Clipboard API and falls back cleanly when Clipboard API fails", async () => {
  let copiedValue = "";
  const okPrimary = await copyTextToClipboard(
    "https://restro.example.com/table/qr-1",
    {
      clipboardWriteText: async (text) => {
        copiedValue = text;
      },
      fallbackCopy: () => false,
    },
  );
  assert.equal(okPrimary, true);
  assert.equal(copiedValue, "https://restro.example.com/table/qr-1");

  let fallbackValue = "";
  const okFallback = await copyTextToClipboard(
    "https://restro.example.com/table/qr-2",
    {
      clipboardWriteText: async () => {
        throw new Error("Clipboard permission denied");
      },
      fallbackCopy: (text) => {
        fallbackValue = text;
        return true;
      },
    },
  );
  assert.equal(okFallback, true);
  assert.equal(fallbackValue, "https://restro.example.com/table/qr-2");

  const failedBoth = await copyTextToClipboard(
    "https://restro.example.com/table/qr-3",
    {
      clipboardWriteText: async () => {
        throw new Error("Denied");
      },
      fallbackCopy: () => false,
    },
  );
  assert.equal(failedBoth, false);

  const emptyResult = await copyTextToClipboard("", {
    clipboardWriteText: async () => {},
  });
  assert.equal(emptyResult, false);
});
