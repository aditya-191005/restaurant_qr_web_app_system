import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import {
  CUSTOMER_SESSION_COOKIE_NAME,
  CustomerAuthError,
  verifyActiveCustomerSession,
} from "@/lib/auth/customer-session";
import { isFirebaseAdminConfigured } from "@/lib/firebase/env";
import { MiseRepositories } from "@/lib/firestore/repositories";

export async function GET(request: Request) {
  if (!isFirebaseAdminConfigured()) {
    return NextResponse.json(
      { error: "Firebase backend is not configured on this server." },
      { status: 503 },
    );
  }

  const cookieStore = await cookies();
  const token = cookieStore.get(CUSTOMER_SESSION_COOKIE_NAME)?.value;

  try {
    await verifyActiveCustomerSession(token);
  } catch (err) {
    if (err instanceof CustomerAuthError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.statusCode },
      );
    }
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const repos = new MiseRepositories();
  const encoder = new TextEncoder();
  let cleanup: (() => void) | null = null;

  const stream = new ReadableStream({
    async start(controller) {
      let closed = false;

      const sendEvent = (eventName: string, data: unknown) => {
        if (closed) return;
        try {
          controller.enqueue(
            encoder.encode(
              `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`,
            ),
          );
        } catch {
          closed = true;
        }
      };

      const pushState = async () => {
        if (closed) return;
        try {
          const liveSession = await verifyActiveCustomerSession(token);
          const snapshot = await repos.getCustomerMenuAndSessionSnapshot(
            {
              restaurantId: liveSession.restaurantId,
              branchId: liveSession.branchId,
            },
            {
              tableId: liveSession.tableId,
              sessionId: liveSession.sessionId,
            },
          );
          sendEvent("state", {
            orders: snapshot.orders,
            notifications: snapshot.notifications,
            assistanceStatus: snapshot.assistanceStatus,
          });
        } catch (err) {
          if (err instanceof CustomerAuthError) {
            sendEvent("session_ended", {
              code: err.code,
              message: err.message,
            });
            cleanup?.();
          }
        }
      };

      await pushState();

      const pollTimer = setInterval(() => {
        void pushState();
      }, 3_500);

      const heartbeat = setInterval(() => {
        sendEvent("ping", { ts: Date.now() });
      }, 15_000);

      cleanup = () => {
        if (closed) return;
        closed = true;
        clearInterval(pollTimer);
        clearInterval(heartbeat);
        try {
          controller.close();
        } catch {
          // Stream already closed
        }
      };

      request.signal.addEventListener("abort", () => {
        cleanup?.();
      });
    },
    cancel() {
      cleanup?.();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
