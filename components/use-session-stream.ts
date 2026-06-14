"use client";

import { useEffect, useState } from "react";
import { isTerminalSessionEvent } from "@/lib/types";
import type { RawSessionEvent, SessionStatus } from "@/lib/types";

export type SessionStreamState = {
  status: SessionStatus | "connecting";
  thinking: boolean;
  messages: { id: string; text: string }[];
  currentTool: string | null;
  tokensIn: number;
  tokensOut: number;
  error: string | null;
  done: boolean;
};

const INITIAL: SessionStreamState = {
  status: "connecting",
  thinking: false,
  messages: [],
  currentTool: null,
  tokensIn: 0,
  tokensOut: 0,
  error: null,
  done: false,
};

function reduce(state: SessionStreamState, ev: RawSessionEvent): SessionStreamState {
  switch (ev.type) {
    case "session.status_running":
      return { ...state, status: "running" };
    case "session.status_rescheduled":
      return { ...state, status: "rescheduling" };
    case "session.status_terminated":
    case "session.deleted":
      return { ...state, status: "terminated", thinking: false };
    case "session.status_idle":
      return { ...state, status: "idle", thinking: false };
    case "agent.thinking":
      return { ...state, thinking: true };
    case "agent.message": {
      const text = (ev.content ?? []).map((b) => b.text ?? "").join("");
      if (!text) return { ...state, thinking: false };
      const id = ev.id ?? `m${state.messages.length}`;
      return { ...state, thinking: false, messages: [...state.messages, { id, text }] };
    }
    case "agent.tool_use":
    case "agent.custom_tool_use":
    case "agent.mcp_tool_use":
      return {
        ...state,
        thinking: false,
        currentTool: typeof ev.name === "string" ? ev.name : state.currentTool,
      };
    case "span.model_request_end": {
      const u = ev.model_usage;
      if (!u) return state;
      return {
        ...state,
        tokensIn: state.tokensIn + (u.input_tokens ?? 0),
        tokensOut: state.tokensOut + (u.output_tokens ?? 0),
      };
    }
    case "session.error": {
      const err = (ev as { error?: { message?: string } }).error;
      return { ...state, error: err?.message ?? "Error en la sesión" };
    }
    default:
      // Ignore user.* echoes, span.model_request_start, thread.* events, etc.
      return state;
  }
}

/**
 * Subscribe to a session's SSE stream (`/api/sessions/:id/stream`) and reduce
 * its events into renderable card state. Lossless across reconnects (the server
 * replays history; we dedupe by event id). Closes on `__done__` / terminal.
 *
 * `epoch` forces a fresh (re)connect when bumped — used after sending a
 * follow-up message, since the stream closes on the prior turn's terminal idle.
 * The server replays full history on reconnect, so the transcript rebuilds.
 */
export function useSessionStream(sessionId: string, epoch = 0): SessionStreamState {
  const [state, setState] = useState<SessionStreamState>(INITIAL);

  // Reset state when `epoch` is bumped (a follow-up was sent) — render-phase
  // reset, React's recommended way to clear state on a prop change without an
  // effect. With state back to INITIAL and a fresh `seen` set below, the stream's
  // history replay rebuilds the transcript cleanly and `done` flips back to false
  // for the new turn.
  const [seenEpoch, setSeenEpoch] = useState(epoch);
  if (epoch !== seenEpoch) {
    setSeenEpoch(epoch);
    setState(INITIAL);
  }

  useEffect(() => {
    const seen = new Set<string>();
    const es = new EventSource(`/api/sessions/${encodeURIComponent(sessionId)}/stream`);

    es.onmessage = (e) => {
      let ev: RawSessionEvent;
      try {
        ev = JSON.parse(e.data) as RawSessionEvent;
      } catch {
        return;
      }
      if (ev.type === "__done__") {
        setState((s) => ({ ...s, done: true, thinking: false }));
        es.close();
        return;
      }
      if (typeof ev.id === "string") {
        if (seen.has(ev.id)) return;
        seen.add(ev.id);
      }
      setState((s) => reduce(s, ev));
      // Close on any terminal event (terminated/deleted/end_turn idle/terminal
      // error) so clean shutdown doesn't hinge on the __done__ frame surviving.
      // A transient (retrying) session.error is NOT terminal, so we keep tailing.
      if (isTerminalSessionEvent(ev)) {
        setState((s) => ({ ...s, done: true }));
        es.close();
      }
    };

    es.onerror = () => {
      // EventSource auto-reconnects; the server replays history so we stay
      // lossless. If the run already finished, __done__ already closed us.
    };

    return () => es.close();
  }, [sessionId, epoch]);

  return state;
}
