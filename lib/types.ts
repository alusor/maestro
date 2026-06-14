// Pure, serializable DTOs shared between server and client.
// IMPORTANT: keep this module free of server-only imports (no @anthropic-ai/sdk,
// no process.env access) so client components can import it safely.

export type AgentSummary = {
  id: string;
  name: string;
  model: string;
  description: string | null;
  version: string | number | null;
  toolCount: number;
  owner: string | null;
  createdAt: string | null;
};

export type SessionStatus =
  | "running"
  | "idle"
  | "rescheduling"
  | "terminated"
  | "unknown";

export type SessionSummary = {
  id: string;
  title: string | null;
  status: SessionStatus;
  agentName: string | null;
  agentId: string | null;
  owner: string | null;
  createdAt: string | null;
  updatedAt: string | null;
};

/** Statuses we consider "running" for the right-rail panel. */
export const ACTIVE_STATUSES: readonly SessionStatus[] = [
  "running",
  "idle",
  "rescheduling",
];

export function isActiveStatus(status: SessionStatus): boolean {
  return ACTIVE_STATUSES.includes(status);
}

export function isActiveSession(session: SessionSummary): boolean {
  return isActiveStatus(session.status);
}

/**
 * A raw Managed Agents session event, forwarded as-is over SSE. The client
 * interprets the `type`s it knows (agent.message, session.status_*, etc.) and
 * ignores the rest, so new event types never break the proxy.
 */
export type RawSessionEvent = {
  id?: string;
  type: string;
  processed_at?: string | null;
  content?: Array<{ type: string; text?: string }>;
  stop_reason?: { type?: string } | null;
  model_usage?: {
    input_tokens?: number;
    output_tokens?: number;
    cache_read_input_tokens?: number;
    cache_creation_input_tokens?: number;
  } | null;
  name?: string;
  [key: string]: unknown;
};

/**
 * Terminal = the session won't emit more events for this run. Pure so the
 * server lib AND the client hook share the exact same gate. A `session.error`
 * counts as terminal only when its retry_status is `terminal` (a transient,
 * retrying error keeps the stream alive).
 */
export function isTerminalSessionEvent(ev: RawSessionEvent): boolean {
  if (ev.type === "session.status_terminated" || ev.type === "session.deleted") {
    return true;
  }
  if (ev.type === "session.status_idle") {
    return ev.stop_reason?.type !== "requires_action";
  }
  if (ev.type === "session.error") {
    const retry = (ev as { error?: { retry_status?: { type?: string } } }).error?.retry_status;
    return retry?.type === "terminal";
  }
  return false;
}
