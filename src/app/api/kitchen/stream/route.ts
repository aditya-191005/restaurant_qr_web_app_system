import { requireStaffRole } from "@/lib/auth/staff-guard";
import { MiseRepositories } from "@/lib/firestore/repositories";
import { toKitchenTicketView } from "@/lib/kitchen/firestore-projection";

export async function GET(request: Request) {
  const guard = await requireStaffRole(["kitchen", "admin"]);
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

      const pushTickets = async () => {
        if (closed) return;
        try {
          const orders = await repos.listActiveKitchenOrders(scope);
          sendEvent("tickets", {
            tickets: orders.map(toKitchenTicketView),
            updatedAt: Date.now(),
          });
        } catch {
          // Keep SSE connection alive across transient Firestore read errors
        }
      };

      await pushTickets();

      const pollTimer = setInterval(() => {
        void pushTickets();
      }, 3_000);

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
