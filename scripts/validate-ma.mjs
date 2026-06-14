// Throwaway validation of the Managed Agents lifecycle against the REAL API.
// Run: node --env-file=.env.local scripts/validate-ma.mjs
// Creates a reusable "maestro-default" cloud environment, a throwaway haiku agent,
// a session, streams its events, dumps the event types + sample shapes, then
// cleans up (deletes the session, archives the throwaway agent; keeps the env).

import { Anthropic } from "@anthropic-ai/sdk";

const client = new Anthropic();
const log = (...a) => console.log(...a);
const j = (o) => JSON.stringify(o, null, 2);

async function ensureEnv() {
  for await (const e of client.beta.environments.list()) {
    if (e.name === "maestro-default") return e;
  }
  return client.beta.environments.create({
    name: "maestro-default",
    config: { type: "cloud", networking: { type: "unrestricted" } },
  });
}

let agent;
let session;

try {
  log("1) environment…");
  const env = await ensureEnv();
  log("   env:", env.id, env.name, env.status ?? "");

  log("2) agent (throwaway, haiku)…");
  agent = await client.beta.agents.create({
    name: "zz-maestro-validation",
    model: "claude-haiku-4-5",
    system: "Responde en una sola frase, en español.",
    tools: [{ type: "agent_toolset_20260401", default_config: { enabled: true } }],
    metadata: { app: "maestro", owner: "validation" },
  });
  log("   agent:", agent.id, "v" + agent.version);

  log("3) session…");
  session = await client.beta.sessions.create({
    agent: agent.id,
    environment_id: env.id,
    title: "validation",
    metadata: { app: "maestro", owner: "validation" },
  });
  log("   session:", session.id, session.status);

  log("4) stream-first, then send kickoff…");
  const stream = await client.beta.sessions.events.stream(session.id);
  await client.beta.sessions.events.send(session.id, {
    events: [
      {
        type: "user.message",
        content: [{ type: "text", text: "Salúdame en una frase y termina. No uses herramientas." }],
      },
    ],
  });

  const seen = new Map();
  const samples = {};
  const interesting = new Set([
    "agent.message",
    "agent.thinking",
    "agent.tool_use",
    "agent.tool_result",
    "session.status_running",
    "session.status_idle",
    "session.status_terminated",
    "span.model_request_start",
    "span.model_request_end",
    "user.message",
  ]);
  const t0 = Date.now();
  for await (const ev of stream) {
    seen.set(ev.type, (seen.get(ev.type) || 0) + 1);
    if (interesting.has(ev.type) && !samples[ev.type]) samples[ev.type] = ev;
    if (ev.type === "session.status_terminated") break;
    if (ev.type === "session.status_idle" && ev.stop_reason?.type !== "requires_action") break;
    if (Date.now() - t0 > 150000) {
      log("   (timeout 150s — breaking)");
      break;
    }
  }

  log("\n--- EVENT TYPES SEEN ---");
  for (const [t, c] of [...seen.entries()].sort()) log(`   ${c}\t${t}`);

  log("\n--- SAMPLE SHAPES ---");
  for (const t of Object.keys(samples)) log(`\n### ${t}\n${j(samples[t])}`);
} catch (e) {
  log("FATAL:", e?.status, e?.message);
  if (e?.error) log(j(e.error));
} finally {
  log("\n5) cleanup…");
  if (session?.id) {
    for (let i = 0; i < 12; i++) {
      try {
        const s = await client.beta.sessions.retrieve(session.id);
        if (s.status !== "running") break;
      } catch {
        break;
      }
      await new Promise((r) => setTimeout(r, 300));
    }
    try {
      await client.beta.sessions.delete(session.id);
      log("   session deleted");
    } catch (e) {
      log("   session delete error:", e?.message);
    }
  }
  if (agent?.id) {
    try {
      await client.beta.agents.archive(agent.id);
      log("   throwaway agent archived");
    } catch (e) {
      log("   agent archive error:", e?.message);
    }
  }
  log("   (maestro-default environment kept for reuse)");
}
