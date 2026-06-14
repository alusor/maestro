// End-to-end validation of the SSE proxy route.
// Requires the dev server running on :3000.
// Run: node --env-file=.env.local scripts/validate-stream.mjs
// Creates a throwaway session, then consumes OUR /api/sessions/:id/stream route
// (route -> lib.streamSessionEvents -> SDK -> SSE) and prints the event types.

import { Anthropic } from "@anthropic-ai/sdk";

const client = new Anthropic();
const log = (...a) => console.log(...a);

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
  const env = await ensureEnv();
  agent = await client.beta.agents.create({
    name: "zz-stream-validation",
    model: "claude-haiku-4-5",
    system: "Responde en una sola frase, en español.",
    tools: [{ type: "agent_toolset_20260401", default_config: { enabled: true } }],
    metadata: { app: "maestro", owner: "validation" },
  });
  session = await client.beta.sessions.create({
    agent: agent.id,
    environment_id: env.id,
    title: "stream-val",
    metadata: { app: "maestro", owner: "validation" },
  });
  await client.beta.sessions.events.send(session.id, {
    events: [{ type: "user.message", content: [{ type: "text", text: "Saluda en una frase y termina." }] }],
  });
  log("session:", session.id);

  log("fetching local SSE route /api/sessions/<id>/stream …");
  const res = await fetch(`http://localhost:3000/api/sessions/${session.id}/stream`, {
    headers: { accept: "text/event-stream" },
  });
  log("HTTP", res.status, "|", res.headers.get("content-type"));

  const reader = res.body.getReader();
  const dec = new TextDecoder();
  const types = new Map();
  const agentTexts = [];
  let buf = "";
  let done = false;
  const t0 = Date.now();

  while (!done) {
    const { value, done: rdone } = await reader.read();
    if (rdone) break;
    buf += dec.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf("\n\n")) >= 0) {
      const frame = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      const dataLine = frame.split("\n").find((l) => l.startsWith("data:"));
      if (!dataLine) continue;
      try {
        const ev = JSON.parse(dataLine.slice(5).trim());
        types.set(ev.type, (types.get(ev.type) || 0) + 1);
        if (ev.type === "agent.message" && Array.isArray(ev.content)) {
          agentTexts.push(ev.content.map((b) => b.text ?? "").join(""));
        }
        if (ev.type === "__done__") done = true;
      } catch {
        // ignore parse errors
      }
    }
    if (Date.now() - t0 > 120000) {
      log("(timeout 120s)");
      break;
    }
  }
  reader.cancel().catch(() => {});

  log("\n--- event types via local SSE route ---");
  for (const [t, c] of [...types.entries()].sort()) log(`   ${c}\t${t}`);
  log("\n--- agent message(s) ---");
  agentTexts.forEach((t) => log("   " + t));
} catch (e) {
  log("FATAL:", e?.status, e?.message);
} finally {
  if (session?.id) {
    try {
      await client.beta.sessions.delete(session.id);
      log("\nsession deleted");
    } catch (e) {
      log("session delete error:", e?.message);
    }
  }
  if (agent?.id) {
    try {
      await client.beta.agents.archive(agent.id);
      log("throwaway agent archived");
    } catch (e) {
      log("agent archive error:", e?.message);
    }
  }
}
