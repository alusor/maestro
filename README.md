# 🎼 Maestro

> One chat conducts an orchestra of autonomous cloud agents.

**Maestro** is a personal **orchestrator agent** — a single "conductor" chat you talk to in plain language that **delegates real work to autonomous agents** running in Anthropic's cloud ([Managed Agents](https://docs.anthropic.com/), beta). You talk to one orchestrator; it decides which agent to use, launches the task, and the execution shows up as a **live card** streaming progress in real time.

Because every agent runs **in Anthropic's cloud sandbox**, the work keeps going whether you're on the web app or the desktop build — and even when your machine is asleep. Maestro is the thin, local conductor on top.

> **Status:** MVP / template. Use it as-is, or as a **starter kit** for building your own personal agent on top of Managed Agents. The default UI copy is in Spanish — swap it freely.

Runs as a web app or packaged as a desktop app with [Electron](https://www.electronjs.org/).

---

## Mental model

There are **two LLM layers** — don't conflate them:

| Layer | Who | Where it runs | SDK | Role |
|---|---|---|---|---|
| **Orchestrator** (the "conductor") | The chat you talk to | On *your* server (Next.js route handler) | Vercel **AI SDK v6** (`ai`, `@ai-sdk/anthropic`) | Converses, reasons, and **calls tools** to coordinate agents |
| **Managed agents** | Autonomous workers | In **Anthropic's cloud sandbox** | `@anthropic-ai/sdk` beta (`client.beta.agents/sessions/…`) | Execute the task (bash, files, web) autonomously until done |

The orchestrator **doesn't do the work** — it hands it out. Its "tools" aren't bash or web; they're operations on the Managed Agents API (list agents, create, start a session, read a result). The heavy lifting happens in the cloud agents, which *do* have a real toolset (bash, files, web browsing).

```
                       YOU
                        │  (natural language)
                        ▼
┌──────────────────────────────────────────────┐
│  ORCHESTRATOR  (app/api/chat — AI SDK v6)      │
│  claude-opus-4-8 + tools:                      │
│   list_agents · create_agent · start_session  │
│   get_session_status · get_session_result     │
│   list_sessions                                │
└───────────────┬────────────────────────────────┘
                │ client.beta.* (lib/managed-agents.ts)
                ▼
┌──────────────────────────────────────────────┐
│  MANAGED AGENTS  (Anthropic cloud, beta)       │
│  agents · sessions · environments · events     │
│  → the agent runs autonomously in a sandbox    │
└───────────────┬────────────────────────────────┘
                │ session events (SSE)
                ▼
   Live card  (components/session-card.tsx)
```

---

## Main flow: delegating a task

1. You ask the orchestrator for something in the chat (e.g. *"research the competition and write me a summary"*).
2. It calls `list_agents` to see what exists; reuses a suitable agent or creates one with `create_agent`.
3. It calls `start_session(agentId, task)` → `lib/managed-agents.ts`:
   - resolves/creates the shared **environment** (`ensureEnvironment`, cached),
   - creates the session and sends the task as a `user.message`,
   - starts the server-side **session driver** (below).
4. A **`<SessionCard>`** (GenUI) appears in the chat, opening its own `EventSource` against `/api/sessions/[id]/stream` and showing live progress.
5. When you ask about the result, the orchestrator uses `get_session_result` (reads the session's `agent.message`s) and answers **grounded in what the agent actually produced** — not making it up.

Sessions from **any** thread or moment are discoverable with `list_sessions`, so you can ask about work started in another conversation.

---

## Key pieces (and why they exist)

### Event streaming (SSE) — `app/api/sessions/[id]/stream/route.ts`
SSE proxy for a session. `streamSessionEvents` (in `lib/managed-agents.ts`) **replays history** (`events.list`, ascending, deduped by `event.id`) and then **attaches the live stream** until a terminal event. This solves the case where the UI subscribes *after* the task already started: nothing is lost.

- The "terminal gate" is a shared pure function (`isTerminalSessionEvent` in `lib/types.ts`) used by both server and client, so they never diverge.
- It only emits `__done__` on a **real** terminal. If the upstream closes without a terminal (the session is still alive), it closes **without** `__done__` so the `EventSource` reconnects and resumes via history replay — instead of freezing on "Done".

### Session driver — `lib/session-driver.ts`
A server-side "driver" that is **independent of the browser**. Why? When an agent calls a host tool (e.g. payment, below), the session parks at `requires_action`. If nobody is watching the SSE at that instant, the call would be orphaned forever. The driver consumes session events inside the long-lived Next process and **answers those calls** until the session reaches a terminal state. It's idempotent (one driver per session, deduped by id) and re-armed on session start or SSE connect.

### Host-side payment tool — `lib/payment-tool.ts`
Demonstrates the **"custom tool executed on the host"** pattern. The agent runs in Anthropic's sandbox and **can't** hold the wallet key (x402/MPP signatures are local). Solution: the agent emits `agent.custom_tool_use` with a URL, Maestro runs `tempo request` **on this machine** (the key never leaves the host), and returns `user.custom_tool_result`. Per-call spend caps (`--max-spend`) bound the risk. *(Optional — only applies if you use the Tempo CLI.)*

### Isolation — `lib/anthropic.ts`
A single Anthropic workspace + app-level isolation via `metadata`:
- **Agents** = shared (listed and reused).
- **Sessions** = per-user, tagged with `metadata.owner` (currently hardcoded to `ADMIN_OWNER="admin"` until real auth lands).
- Every resource carries `metadata.app = "maestro"` (`APP_TAG`).
- ⚠️ The SDK's `list` APIs do **not** filter by `metadata.owner` server-side; per-user scoping must be enforced app-side once you add real auth.

### Conversation persistence — `lib/threads.ts`
Currently **client-side** (localStorage): a `maestro.threads` index + one blob per thread + `maestro.activeThread`. Real persistence (e.g. MongoDB Atlas) is on the roadmap.

---

## Project structure

```
app/
  page.tsx                       # server component: lists agents+sessions, initial render
  api/chat/route.ts              # ORCHESTRATOR — AI SDK v6 streamText + tools
  api/agents/route.ts            # GET list / POST create agent
  api/agents/[id]/archive/route.ts   # archive (Managed Agents has NO delete)
  api/sessions/route.ts          # GET list sessions
  api/sessions/[id]/stream/route.ts  # SSE proxy for a session (live events)
  api/sessions/[id]/messages/route.ts# follow-up: send a message to an idle session
lib/
  anthropic.ts                   # server-only client + APP_TAG / ADMIN_OWNER
  managed-agents.ts              # wrappers over client.beta.* + streamSessionEvents
  session-driver.ts              # server-side driver (answers tool calls with no UI)
  payment-tool.ts                # host-side custom tool (Tempo / x402)
  threads.ts                     # conversation history (localStorage)
  types.ts                       # pure DTOs + isTerminalSessionEvent (shared)
components/
  workspace.tsx                  # layout: chat (left) + rail (right), polls every 8s
  chat-panel.tsx                 # chat with useChat, markdown, reasoning, multi-thread
  session-card.tsx               # live card (EventSource → session events)
  use-session-stream.ts          # hook reducing SSE events to UI state
  agents-rail.tsx · available-agents.tsx · create-agent-box.tsx · running-sessions.tsx
  markdown.tsx · ui.tsx
electron/main.js                 # spawns the Next standalone server and opens the window
scripts/                         # copy-standalone-assets + SDK validation scripts
```

---

## Requirements

- Node.js 20+
- A valid `ANTHROPIC_API_KEY`, in a workspace with the **Managed Agents beta** enabled.

Create `.env.local` at the root:

```bash
ANTHROPIC_API_KEY=sk-ant-...
# Optional (payment tool): only if you use the Tempo CLI
# MAESTRO_TEMPO_BIN=/path/to/tempo
# MAESTRO_MAX_SPEND=1.00
```

The key is read from the environment at runtime and is **server-only** — it never enters the client bundle (used only in `lib/` and route handlers). In the desktop app, `electron/main.js` loads `.env.local` at startup and inherits it to the Next server.

---

## Development (web)

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

> This project uses **Next.js 16** with notable changes vs earlier versions. Before touching framework code, read the relevant guide in `node_modules/next/dist/docs/` (see `AGENTS.md`). React 19, Tailwind v4 (CSS-first `@theme` in `app/globals.css`, no config file), Turbopack by default.

---

## Desktop app (Electron)

Uses Next's **standalone output** (`output: 'standalone'` in `next.config.ts`): `next build` emits a minimal Node server at `.next/standalone/server.js`. Electron launches it as a child process on a free port, waits for it to respond, and loads that URL. SSE and API routes work as-is over `localhost`.

```bash
npm run electron:dev     # Electron against `next dev` (:3000) with hot reload + DevTools
```

Local production build:

```bash
npm run build:desktop    # next build + copies public/ and .next/static into standalone
npm run electron:start    # finds a free port, spawns server.js and loads the window
```

Package (POC):

```bash
npm run build:dist        # unsigned app in dist-electron/ (electron-builder)
```

The macOS target is `dir` (a plain unsigned `.app`) to avoid codesigning friction in the POC. For real distribution, switch the target to `dmg` and add signing/notarization.

---

## Scripts

| Script | Description |
|---|---|
| `npm run dev` | Next dev server (web) |
| `npm run build` / `start` | Next production build / serve it |
| `npm run lint` | ESLint |
| `npm run build:desktop` | `next build` + copy assets into standalone |
| `npm run electron:dev` | Electron against `next dev` (hot reload) |
| `npm run electron:start` | Electron against the prebuilt standalone |
| `npm run build:dist` | Package the desktop app into `dist-electron/` |

---

## Extending it

- **Give the orchestrator more capabilities:** add a `tool({...})` in `app/api/chat/route.ts` (with a Zod `inputSchema`) and, if it touches the Managed Agents API, its wrapper in `lib/managed-agents.ts`. Remember to update the `SYSTEM` prompt so the orchestrator knows when to use it.
- **Give agents more capabilities:** configured in `createAgent` (the `agent_toolset_*`). The **host-side custom tool** pattern (like `PAY_TOOL`) works for anything that must run on your machine with secrets that can't live in the sandbox.
- **Surface new events in the UI:** the reducer is in `components/use-session-stream.ts`; raw events are forwarded losslessly, so adding support for a new type doesn't break the proxy.

The beta SDK exposes much more than this app uses today — server-scheduled **deployments** (cron), **multiagent** coordinators, an approval gate (`requires_action` + `tool_confirmation`), vaults, outcomes/rubrics, and webhooks. All good starting points.

---

## Roadmap / known limitations

- **Real persistence + auth:** today localStorage + a hardcoded owner.
- **Approval gate:** `requires_action` is detected but the reducer collapses it to "idle"; a "Waiting for approval / Approve" UI is missing.
- **No progress %:** the API exposes no completion percentage; any progress bar would be fictional (use an indeterminate spinner, or "step N of M" of an app-defined plan).
- **Incremental replay:** today the full history replays on each reconnect (fine for an MVP; cursor-based replay is pending).
- **`MAX_ITEMS=200`** truncates listings without an explicit signal.

---

## Notes

- `output: 'standalone'` and a custom server are mutually exclusive; here only the generated `server.js` is consumed.
- Agents have **no delete** — only `archive` (permanent, read-only; existing sessions survive). Validated: `agents.delete === undefined`.
- `npm audit` may report transitive electron-builder vulnerabilities; those are in the packaging toolchain, not the app runtime.

---

## License

[MIT](./LICENSE) © 2026 Eduardo Vélez Santiago
