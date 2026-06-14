import { streamSessionEvents } from "@/lib/managed-agents";
import { handlePaymentToolUse, isPaymentToolUse } from "@/lib/payment-tool";
import { isTerminalSessionEvent } from "@/lib/types";

// Server-side session driver. Payment handling MUST NOT depend on a browser
// watching the SSE stream: when the agent calls pay_for_resource the session
// parks in `requires_action`, and if no viewer is connected at that moment the
// tool call is orphaned forever. This driver consumes the session's events in
// the (persistent) next-server process, independent of any UI, and answers
// payment tool calls until the session reaches a terminal state. The browser's
// /api/sessions/[id]/stream route is now purely a UI forwarder.

// One driver per session. The Map both dedupes concurrent starts and keeps the
// promise referenced so it isn't GC'd mid-run.
const active = new Map<string, Promise<void>>();

const MAX_EMPTY_RECONNECTS = 100; // backstop against a hot reconnect loop

/** Start a driver for this session if one isn't already running. Idempotent. */
export function ensureSessionDriver(sessionId: string): void {
  if (active.has(sessionId)) return;
  const p = runDriver(sessionId).finally(() => active.delete(sessionId));
  active.set(sessionId, p);
}

async function runDriver(sessionId: string): Promise<void> {
  let emptyReconnects = 0;
  while (emptyReconnects < MAX_EMPTY_RECONNECTS) {
    let sawTerminal = false;
    let sawAny = false;
    try {
      // streamSessionEvents replays history (so a tool call that happened while
      // we were down is re-seen) then tails the live stream. handlePaymentToolUse
      // is idempotent per event id, so re-seeing a handled call is harmless.
      for await (const ev of streamSessionEvents(sessionId)) {
        sawAny = true;
        if (isPaymentToolUse(ev)) await handlePaymentToolUse(sessionId, ev);
        if (isTerminalSessionEvent(ev)) sawTerminal = true;
      }
    } catch (e) {
      // 404 (deleted) / 403 (gone): stop. Anything else: allow a backoff retry.
      const status = (e as { status?: number })?.status;
      if (status === 404 || status === 403) return;
    }
    // Terminal (terminated, end_turn idle, terminal error) → nothing more to do
    // until a new turn starts; the driver is re-armed on the next session start
    // or SSE connect via ensureSessionDriver.
    if (sawTerminal) return;
    // Non-terminal EOF — reconnect. Reset the backstop when we actually saw
    // events; otherwise count down so a dead/parked session can't spin forever.
    emptyReconnects = sawAny ? 0 : emptyReconnects + 1;
    await new Promise((r) => setTimeout(r, sawAny ? 500 : 3000));
  }
}
