import type { NextRequest } from "next/server";
import { streamSessionEvents } from "@/lib/managed-agents";
import { ensureSessionDriver } from "@/lib/session-driver";
import { isTerminalSessionEvent } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

// SSE proxy for a single Managed Agents session. Forwards each raw event as a
// `data:` line; the client interprets the `type`. Emits a final `__done__` so
// the client closes the EventSource instead of auto-reconnecting forever.
export async function GET(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const { signal } = request;
  const encoder = new TextEncoder();

  // Re-arm the server-side driver so payment tool calls are handled regardless
  // of this connection's lifetime (and across server restarts, when a viewer
  // reconnects). This route only forwards events to the UI.
  ensureSessionDriver(id);

  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      const write = (obj: unknown) => {
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(obj)}\n\n`));
        } catch {
          // controller already closed (client gone)
        }
      };
      let sawTerminal = false;
      try {
        for await (const event of streamSessionEvents(id, signal)) {
          if (signal.aborted) break;
          write(event);
          if (isTerminalSessionEvent(event)) sawTerminal = true;
        }
      } catch (e) {
        write({
          type: "session.error",
          error: { message: e instanceof Error ? e.message : "Error en el stream" },
        });
        sawTerminal = true; // a thrown error ends this connection — tell the client to stop
      } finally {
        // Emit __done__ ONLY on a real terminal. On a non-terminal upstream EOF
        // (session still running) close WITHOUT it so the EventSource reconnects
        // and resumes via history replay instead of freezing as "Completado".
        if (!signal.aborted && sawTerminal) write({ type: "__done__" });
        try {
          controller.close();
        } catch {
          // already closed
        }
      }
    },
  });

  return new Response(body, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
