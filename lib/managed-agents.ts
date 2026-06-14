import { ADMIN_OWNER, APP_TAG, getAnthropic } from "@/lib/anthropic";
import { PAY_TOOL } from "@/lib/payment-tool";
import { ensureSessionDriver } from "@/lib/session-driver";
import { isTerminalSessionEvent } from "@/lib/types";
import type {
  AgentSummary,
  RawSessionEvent,
  SessionStatus,
  SessionSummary,
} from "@/lib/types";

// Thin, defensive wrappers over the Managed Agents beta. The @anthropic-ai/sdk
// beta types are verbose and may drift, so we read fields defensively and map
// to the lean DTOs the UI consumes.

const MAX_ITEMS = 200;

type RawModel = string | { id?: string } | null | undefined;
type RawMeta = Record<string, unknown> | null | undefined;

function modelId(model: RawModel): string {
  if (!model) return "—";
  if (typeof model === "string") return model;
  return model.id ?? "—";
}

function metaValue(meta: RawMeta, key: string): string | null {
  const value = meta?.[key];
  return typeof value === "string" ? value : null;
}

function normalizeStatus(status: unknown): SessionStatus {
  if (
    status === "running" ||
    status === "idle" ||
    status === "rescheduling" ||
    status === "terminated"
  ) {
    return status;
  }
  return "unknown";
}

type RawAgent = {
  id: string;
  name?: string;
  model?: RawModel;
  description?: string | null;
  version?: string | number;
  tools?: unknown[];
  metadata?: RawMeta;
  created_at?: string;
};

function toAgentSummary(raw: unknown): AgentSummary {
  const a = raw as RawAgent;
  return {
    id: a.id,
    name: a.name ?? "(sin nombre)",
    model: modelId(a.model),
    description: a.description ?? null,
    version: a.version ?? null,
    toolCount: Array.isArray(a.tools) ? a.tools.length : 0,
    owner: metaValue(a.metadata, "owner"),
    createdAt: a.created_at ?? null,
  };
}

/**
 * List every agent in the workspace. Agents are company-shared in this MVP, so
 * we intentionally do NOT filter by owner — they are all reusable.
 */
export async function listAgents(): Promise<AgentSummary[]> {
  const client = getAnthropic();
  const out: AgentSummary[] = [];
  for await (const raw of client.beta.agents.list()) {
    out.push(toAgentSummary(raw));
    if (out.length >= MAX_ITEMS) break;
  }
  return out;
}

type RawSession = {
  id: string;
  title?: string | null;
  status?: unknown;
  agent?: { id?: string; name?: string } | null;
  metadata?: RawMeta;
  created_at?: string;
  updated_at?: string;
};

function toSessionSummary(raw: unknown): SessionSummary {
  const s = raw as RawSession;
  return {
    id: s.id,
    title: s.title ?? null,
    status: normalizeStatus(s.status),
    agentName: s.agent?.name ?? null,
    agentId: s.agent?.id ?? null,
    owner: metaValue(s.metadata, "owner"),
    createdAt: s.created_at ?? null,
    updatedAt: s.updated_at ?? null,
  };
}

export async function listSessions(): Promise<SessionSummary[]> {
  const client = getAnthropic();
  const out: SessionSummary[] = [];
  for await (const raw of client.beta.sessions.list()) {
    out.push(toSessionSummary(raw));
    if (out.length >= MAX_ITEMS) break;
  }
  out.sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));
  return out;
}

export type CreateAgentInput = {
  name: string;
  model: string;
  system?: string;
  enableTools?: boolean;
  owner?: string;
};

export async function createAgent(input: CreateAgentInput): Promise<AgentSummary> {
  const client = getAnthropic();
  const created = await client.beta.agents.create({
    name: input.name,
    model: input.model,
    ...(input.system ? { system: input.system } : {}),
    // Tool-enabled agents also get the host-side payment tool: maestro signs and
    // pays on this machine when the agent calls it (the wallet key can't live in
    // the cloud sandbox). See lib/payment-tool.ts.
    ...(input.enableTools
      ? {
          tools: [
            { type: "agent_toolset_20260401", default_config: { enabled: true } },
            PAY_TOOL,
          ],
        }
      : {}),
    // Ownership/isolation is enforced app-side; agents are company-shared here.
    metadata: { app: APP_TAG, owner: input.owner ?? "company" },
  });
  return toAgentSummary(created);
}

const ENVIRONMENT_NAME = "maestro-default";
let environmentPromise: Promise<string> | null = null;

async function findEnvironmentId(): Promise<string | null> {
  const client = getAnthropic();
  for await (const env of client.beta.environments.list()) {
    const e = env as unknown as { id: string; name?: string };
    if (e.name === ENVIRONMENT_NAME) return e.id;
  }
  return null;
}

async function resolveEnvironment(): Promise<string> {
  const client = getAnthropic();
  const existing = await findEnvironmentId();
  if (existing) return existing;
  try {
    const created = await client.beta.environments.create({
      name: ENVIRONMENT_NAME,
      config: { type: "cloud", networking: { type: "unrestricted" } },
    });
    return (created as unknown as { id: string }).id;
  } catch (e) {
    // Lost a create race (unique name 409), or the name is taken by an archived
    // env. Re-resolve to the existing one; otherwise surface an actionable error.
    const afterConflict = await findEnvironmentId();
    if (afterConflict) return afterConflict;
    throw new Error(
      `No se pudo crear ni encontrar el environment '${ENVIRONMENT_NAME}' (los nombres deben ser únicos; podría existir archivado). Detalle: ${
        e instanceof Error ? e.message : "error desconocido"
      }`,
    );
  }
}

/**
 * Reuse the shared cloud environment, creating it once. Concurrent callers
 * share a single in-process resolution (cached promise), so a cold-start race
 * never double-creates; a failed resolution clears the cache so the next call
 * retries.
 */
export async function ensureEnvironment(): Promise<string> {
  if (!environmentPromise) {
    environmentPromise = resolveEnvironment().catch((e) => {
      environmentPromise = null;
      throw e;
    });
  }
  return environmentPromise;
}

export type StartSessionInput = {
  agentId: string;
  task: string;
  owner?: string;
  title?: string;
};

export type StartedSession = {
  sessionId: string;
  agentId: string;
  agentName: string | null;
  environmentId: string;
  status: SessionStatus;
};

/**
 * Start a session for an agent and kick off the task. The SSE route replays
 * history (events.list) on connect, so the UI card won't miss these early
 * events even though it subscribes after the kickoff.
 */
export async function startSession(input: StartSessionInput): Promise<StartedSession> {
  const client = getAnthropic();
  const environmentId = await ensureEnvironment();
  const created = await client.beta.sessions.create({
    agent: input.agentId,
    environment_id: environmentId,
    title: input.title ?? input.task.slice(0, 80),
    metadata: { app: APP_TAG, owner: input.owner ?? ADMIN_OWNER },
  });
  const s = created as unknown as {
    id: string;
    status?: unknown;
    agent?: { id?: string; name?: string } | null;
  };
  await client.beta.sessions.events.send(s.id, {
    events: [{ type: "user.message", content: [{ type: "text", text: input.task }] }],
  });
  // Drive the session server-side so payment tool calls are answered even when
  // no browser is watching the SSE stream. Independent of the UI; runs to a
  // terminal state. See lib/session-driver.ts.
  ensureSessionDriver(s.id);
  return {
    sessionId: s.id,
    agentId: input.agentId,
    agentName: s.agent?.name ?? null,
    environmentId,
    status: normalizeStatus(s.status),
  };
}

/**
 * Send a follow-up user message to an existing session (the agent went idle
 * awaiting input — e.g. asking us to retry with corrected data). Re-arms the
 * server-side driver: the new turn may call the payment tool again, and the
 * driver (not the browser) is what answers it. See lib/session-driver.ts.
 */
export async function sendUserMessage(sessionId: string, text: string): Promise<void> {
  const client = getAnthropic();
  await client.beta.sessions.events.send(sessionId, {
    events: [{ type: "user.message", content: [{ type: "text", text }] }],
  });
  ensureSessionDriver(sessionId);
}

/** Retrieve one session as a lean summary. */
export async function getSession(sessionId: string): Promise<SessionSummary> {
  const client = getAnthropic();
  const s = await client.beta.sessions.retrieve(sessionId);
  return toSessionSummary(s);
}

const RESULT_CHAR_LIMIT = 30000;

/**
 * Read a session's RESULT — the agent's own messages (`agent.message` text),
 * concatenated. Lets the orchestrator ground follow-up answers in what an agent
 * actually found/produced, instead of guessing. Truncated to keep the
 * orchestrator's context bounded.
 */
export async function getSessionResult(sessionId: string): Promise<{
  status: SessionStatus;
  agentName: string | null;
  text: string;
  truncated: boolean;
}> {
  const client = getAnthropic();

  let agentName: string | null = null;
  let status: SessionStatus = "unknown";
  try {
    const summary = toSessionSummary(await client.beta.sessions.retrieve(sessionId));
    agentName = summary.agentName;
    status = summary.status;
  } catch {
    // session may be gone; still attempt to read whatever events remain
  }

  const parts: string[] = [];
  for await (const ev of client.beta.sessions.events.list(sessionId, { order: "asc" })) {
    const e = ev as unknown as RawSessionEvent;
    if (e.type === "agent.message" && Array.isArray(e.content)) {
      const text = e.content.map((b) => b.text ?? "").join("");
      if (text.trim()) parts.push(text);
    }
  }

  let text = parts.join("\n\n");
  const truncated = text.length > RESULT_CHAR_LIMIT;
  if (truncated) text = `${text.slice(0, RESULT_CHAR_LIMIT)}\n\n[…resultado truncado…]`;
  return { status, agentName, text, truncated };
}

/**
 * Archive an agent. NOTE: Managed Agents have no delete — archive is the only
 * removal, it's PERMANENT (read-only, unreferenceable by new sessions), and it
 * does NOT delete the agent's existing sessions. Archived agents drop out of
 * listAgents (the SDK excludes archived by default).
 */
export async function archiveAgent(agentId: string): Promise<void> {
  const client = getAnthropic();
  await client.beta.agents.archive(agentId);
}

/**
 * Yield a session's events losslessly: replay history (events.list, oldest
 * first) deduped by event id — yielded as we page so memory stays flat — then
 * tail the live stream until a terminal event. `terminal` reflects the LAST
 * history event, so a resumed/multi-turn session whose history ends mid-run
 * still falls through to the live stream. `signal` aborts the upstream fetch.
 */
export async function* streamSessionEvents(
  sessionId: string,
  signal?: AbortSignal,
): AsyncGenerator<RawSessionEvent> {
  const client = getAnthropic();
  const seen = new Set<string>();

  let terminal = false;
  for await (const ev of client.beta.sessions.events.list(sessionId, { order: "asc" })) {
    if (signal?.aborted) return;
    const e = ev as unknown as RawSessionEvent;
    const id = typeof e.id === "string" ? e.id : "";
    if (id) {
      if (seen.has(id)) continue;
      seen.add(id);
    }
    yield e;
    terminal = isTerminalSessionEvent(e);
  }
  if (terminal || signal?.aborted) return;

  const stream = await client.beta.sessions.events.stream(sessionId, undefined, { signal });
  for await (const ev of stream) {
    if (signal?.aborted) return;
    const e = ev as unknown as RawSessionEvent;
    const id = typeof e.id === "string" ? e.id : "";
    if (id && seen.has(id)) {
      if (isTerminalSessionEvent(e)) return;
      continue;
    }
    if (id) seen.add(id);
    yield e;
    if (isTerminalSessionEvent(e)) return;
  }
}
