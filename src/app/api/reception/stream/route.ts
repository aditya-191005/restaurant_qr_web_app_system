import { requireStaffRole } from "@/lib/auth/staff-guard";
import { MiseRepositories } from "@/lib/firestore/repositories";
import { loadFirestoreReceptionState } from "@/lib/reception/firestore-projection";

export async function GET(request: Request) {
  const guard = await requireStaffRole(["reception", "admin"]);
  if (guard.error) return guard.error;

  const scope = {
    restaurantId: guard.session.restaurantId,
    branchId: guard.session.branchId,
  };
  const repos = new MiseRepositories();
  const encoder = new TextEncoder();
  let cleanup: (() => void) | null = null;

  const stream = new ReadableStream({
    async start(controller) {
      let closed = false;

      const sendEvent = (eventName: string, payload: unknown) => {
        if (closed) return;
        try {
          controller.enqueue(
            encoder.encode(
              `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`,
            ),
          );
        } catch {
          closed = true;
        }
      };

      const pushSnapshot = async () => {
        if (closed) return;
        try {
          const state = await loadFirestoreReceptionState(repos, scope);
          sendEvent("state", { state });
        } catch {
          // Keep SSE connection alive across transient Firestore read errors
        }
      };

      await pushSnapshot();

      const pollTimer = setInterval(() => {
        void pushSnapshot();
      }, 4_000);

      const heartbeat = setInterval(() => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(": keepalive\n\n"));
        } catch {
          closed = true;
        }
      }, 20_000);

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
