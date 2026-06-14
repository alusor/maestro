import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { getAnthropic } from "@/lib/anthropic";
import type { RawSessionEvent } from "@/lib/types";

// Host-side payment tool. The agent runs in Anthropic's cloud sandbox and CANNOT
// hold the Tempo wallet key: x402/MPP payments sign locally (secp256k1), so a
// vault `environment_variable` credential — substituted only at egress — would
// have the agent sign with an opaque placeholder and produce an invalid
// signature. Instead we keep the key on this host (~/.tempo/wallet/keys.toml)
// and expose a custom tool: the agent emits `agent.custom_tool_use`, maestro
// executes `tempo request` here, and returns `user.custom_tool_result`. The key
// never leaves the machine; the wallet's $100 limit + per-call --max-spend cap
// the blast radius. See shared/managed-agents-tools.md → Vaults (caveat) and
// shared/managed-agents-client-patterns.md → Pattern 9.

const execFileAsync = promisify(execFile);

/** Tool name the agent calls. Must match PAY_TOOL.name. */
const TOOL_NAME = "pay_for_resource";

/** Resolve the tempo binary; PATH in a spawned Node/Electron process may omit it. */
const TEMPO_BIN =
  process.env.MAESTRO_TEMPO_BIN || join(homedir(), ".tempo", "bin", "tempo");

/** Hard per-call spend cap (USDC.e), layered on top of the wallet's $100 key limit. */
const MAX_SPEND = process.env.MAESTRO_MAX_SPEND || "1.00";

const EXEC_TIMEOUT_MS = 120_000;
const RESULT_CHAR_LIMIT = 8_000;

/**
 * Custom tool added to every tool-enabled agent. The agent supplies the URL it
 * already knows; the host signs and pays. Description is prescriptive about WHEN
 * to call it (recent Opus models reach for tools conservatively).
 */
export const PAY_TOOL = {
  type: "custom" as const,
  name: TOOL_NAME,
  description:
    "Realiza una petición HTTP a un recurso de pago (MPP / x402) y la paga " +
    "automáticamente con la wallet de Tempo del host. Llámalo cuando un endpoint " +
    "requiera pago (responde HTTP 402) — por ejemplo, para tomar/comprar un recurso. " +
    "La firma y el pago ocurren de forma segura en el host: tú solo indicas la URL y, " +
    "si aplica, el método y el cuerpo. Hay un tope de gasto por llamada; si se excede, " +
    "la petición falla y se reporta el error.",
  input_schema: {
    type: "object" as const,
    properties: {
      url: { type: "string", description: "URL completa del endpoint de pago." },
      method: {
        type: "string",
        enum: ["GET", "POST"],
        description: "Método HTTP. Por defecto GET.",
      },
      json_body: {
        type: "string",
        description: "Cuerpo en JSON (como string) para peticiones POST. Opcional.",
      },
    },
    required: ["url"],
    additionalProperties: false,
  },
};

/** True if this event is a call to our payment tool. */
export function isPaymentToolUse(ev: RawSessionEvent): boolean {
  return ev.type === "agent.custom_tool_use" && ev.name === TOOL_NAME;
}

// Dedupe across SSE reconnects: a tool call sits in history (session is idle with
// `requires_action`) and replays on every reconnect until we answer it. Without
// this guard a reconnect would re-run the payment. maestro is a long-lived Node
// process, so a module-level Set is the right scope.
const handled = new Set<string>();

type PaymentInput = { url?: unknown; method?: unknown; json_body?: unknown };

/**
 * Execute a payment on the host and send the result back to the session. Never
 * throws — failures are reported to the agent as an `is_error` tool result so it
 * can react. Idempotent per tool-use id.
 */
export async function handlePaymentToolUse(
  sessionId: string,
  ev: RawSessionEvent,
): Promise<void> {
  const toolUseId = typeof ev.id === "string" ? ev.id : null;
  if (!toolUseId) return; // can't correlate a result without the sevt_ id
  if (handled.has(toolUseId)) return;
  handled.add(toolUseId);

  const input = (ev.input ?? {}) as PaymentInput;
  const url = typeof input.url === "string" ? input.url : "";
  const method = input.method === "POST" ? "POST" : "GET";
  const jsonBody = typeof input.json_body === "string" ? input.json_body : null;

  let text: string;
  let isError = false;

  if (!url || !/^https?:\/\//i.test(url)) {
    text = `URL inválida: ${JSON.stringify(input.url)}. Debe empezar con http(s)://`;
    isError = true;
  } else {
    const args = ["request", "-j", "--max-spend", MAX_SPEND];
    if (method === "POST") {
      args.push("-X", "POST");
      if (jsonBody) args.push("--json", jsonBody);
    }
    args.push("--", url); // stop flag parsing so a URL can't be read as an option
    try {
      const { stdout } = await execFileAsync(TEMPO_BIN, args, {
        timeout: EXEC_TIMEOUT_MS,
        maxBuffer: 10 * 1024 * 1024,
        env: process.env, // tempo reads the key from ~/.tempo/wallet/keys.toml
      });
      text = stdout.trim() || "(respuesta vacía)";
    } catch (e) {
      isError = true;
      // execFile errors carry stdout/stderr from the failed command (tempo emits
      // JSON errors like {"code":"E_NETWORK",...}); surface them to the agent.
      const err = e as { stdout?: string; stderr?: string; message?: string };
      text =
        (err.stdout || "").trim() ||
        (err.stderr || "").trim() ||
        err.message ||
        "Fallo al ejecutar el pago.";
    }
  }

  if (text.length > RESULT_CHAR_LIMIT) {
    text = `${text.slice(0, RESULT_CHAR_LIMIT)}\n\n[…resultado truncado…]`;
  }

  try {
    const client = getAnthropic();
    await client.beta.sessions.events.send(sessionId, {
      events: [
        {
          type: "user.custom_tool_result",
          custom_tool_use_id: toolUseId,
          content: [{ type: "text", text }],
          is_error: isError,
        },
      ],
    } as Parameters<typeof client.beta.sessions.events.send>[1]);
  } catch {
    // If we can't deliver the result, drop the dedupe guard so a later
    // reconnect/replay can retry delivery rather than leaving the session wedged.
    handled.delete(toolUseId);
  }
}
