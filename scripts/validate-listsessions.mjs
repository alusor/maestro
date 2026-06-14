// E2E: from a FRESH thread (no sessionId in context), the orchestrator finds a
// prior session via list_sessions and reads it via get_session_result.
// Requires the dev server on :3000. Run: node --env-file=.env.local scripts/validate-listsessions.mjs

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
    name: "zz-crossthread-validation",
    model: "claude-haiku-4-5",
    system: "Sigue las instrucciones al pie de la letra.",
    tools: [{ type: "agent_toolset_20260401", default_config: { enabled: true } }],
    metadata: { app: "maestro", owner: "validation" },
  });
  session = await client.beta.sessions.create({
    agent: agent.id,
    environment_id: env.id,
    title: "crossthread-val",
    metadata: { app: "maestro", owner: "validation" },
  });
  await client.beta.sessions.events.send(session.id, {
    events: [
      {
        type: "user.message",
        content: [
          {
            type: "text",
            text: "No uses herramientas. Responde EXACTAMENTE: 'El código secreto del proyecto es ZX-77.' y termina.",
          },
        ],
      },
    ],
  });
  log("session:", session.id);

  for (let i = 0; i < 60; i++) {
    let found = false;
    for await (const ev of client.beta.sessions.events.list(session.id, { order: "asc" })) {
      if (ev.type === "agent.message") {
        found = true;
        break;
      }
    }
    if (found) break;
    await new Promise((r) => setTimeout(r, 500));
  }

  log("preguntando en un hilo NUEVO (historial vacío, sin sessionId)…");
  const res = await fetch("http://localhost:3000/api/chat", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      messages: [
        {
          id: "u1",
          role: "user",
          parts: [
            {
              type: "text",
              text: "Sin iniciar nada nuevo, busca entre mis sesiones recientes la del agente «zz-crossthread-validation» y dime exactamente cuál es el código secreto del proyecto.",
            },
          ],
        },
      ],
    }),
  });
  log("chat HTTP", res.status);

  const reader = res.body.getReader();
  const dec = new TextDecoder();
  const tools = new Set();
  let buf = "";
  let text = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf("\n\n")) >= 0) {
      const fr = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      const dl = fr.split("\n").find((l) => l.startsWith("data:"));
      if (!dl) continue;
      const raw = dl.slice(5).trim();
      if (raw === "[DONE]") continue;
      try {
        const ev = JSON.parse(raw);
        if (ev.toolName) tools.add(ev.toolName);
        if (ev.type === "text-delta" && ev.delta) text += ev.delta;
      } catch {
        // ignore
      }
    }
  }

  log("tools called:", [...tools].join(", ") || "(none)");
  log("final answer:", text.trim());
  log("mentions ZX-77:", /ZX-77/i.test(text) ? "YES ✓" : "NO ✗");
} catch (e) {
  log("FATAL:", e?.status, e?.message);
} finally {
  if (session?.id) {
    try {
      await client.beta.sessions.delete(session.id);
      log("session deleted");
    } catch (e) {
      log("session delete error:", e?.message);
    }
  }
  if (agent?.id) {
    try {
      await client.beta.agents.archive(agent.id);
      log("agent archived");
    } catch (e) {
      log("agent archive error:", e?.message);
    }
  }
}
