import { anthropic } from "@ai-sdk/anthropic";
import {
  convertToModelMessages,
  smoothStream,
  stepCountIs,
  streamText,
  tool,
  type UIMessage,
} from "ai";
import { z } from "zod";
import {
  createAgent,
  getSession,
  getSessionResult,
  listAgents,
  listSessions,
  startSession,
} from "@/lib/managed-agents";

export const runtime = "nodejs";
export const maxDuration = 60;

const SYSTEM = `Eres el hilo conductor de Maestro: un orquestador personal de agentes. Ayudas a tu usuario a operar mejor: investigar datos, generar insights, redactar y coordinar tareas. No haces el trabajo pesado tú mismo — lo delegas a agentes administrados que corren en la nube y lo coordinas.

Coordinas "agentes administrados" (managed agents) que viven en el workspace de la compañía y se reutilizan. Herramientas:
- list_agents: ver los agentes disponibles.
- create_agent: crear uno nuevo (solo si ninguno existente sirve para la tarea).
- start_session: iniciar una sesión en vivo de un agente para una tarea; la interfaz mostrará una tarjeta con su ejecución en tiempo real.
- get_session_status: consultar el estado de una sesión.
- get_session_result: leer el RESULTADO/transcripción de una sesión (lo que el agente investigó o produjo).
- list_sessions: listar sesiones recientes del workspace (de cualquier hilo o momento) para encontrar una sesión anterior.

Flujo típico para delegar: list_agents → reutiliza el agente adecuado (o create_agent si no hay ninguno) → start_session con el agentId y la tarea. Después de iniciar, dile al usuario en una frase que el agente ya está corriendo y que puede seguir su avance en la tarjeta.

Pautas:
- Responde en español, claro y conciso. Lidera con la conclusión.
- Reutiliza agentes existentes antes de crear nuevos.
- Si el usuario pregunta sobre lo que un agente investigó, encontró o produjo, PRIMERO usa get_session_result con el sessionId de esa sesión (lo tienes del resultado de start_session) y responde con base en eso — no inventes ni respondas sin leer el resultado.
- Si la sesión NO se inició en esta conversación (es de otro hilo, anterior, o quedó pendiente), usa list_sessions para ubicarla por título/agente/fecha y luego get_session_result con su sessionId.
- No inventes estados ni resultados: usa get_session_status / get_session_result o la tarjeta en vivo.
- Para decisiones menores elige una opción razonable y avanza; pregunta solo cuando de verdad cambie el resultado.`;

export async function POST(request: Request) {
  const { messages }: { messages: UIMessage[] } = await request.json();

  const result = streamText({
    model: anthropic("claude-opus-4-8"),
    system: SYSTEM,
    messages: await convertToModelMessages(messages),
    stopWhen: stepCountIs(8),
    experimental_transform: smoothStream({ chunking: "word", delayInMs: 18 }),
    providerOptions: {
      anthropic: {
        thinking: { type: "adaptive", display: "summarized" },
        effort: "medium",
      },
    },
    tools: {
      list_agents: tool({
        description:
          "Lista los agentes administrados disponibles en el workspace para reutilizarlos. Úsalo cuando el usuario pregunte qué agentes existen, cuál usar, o antes de crear/iniciar uno (reutiliza si ya existe uno adecuado).",
        inputSchema: z.object({}),
        execute: async () => {
          const agents = await listAgents();
          return {
            count: agents.length,
            agents: agents.map((a) => ({
              id: a.id,
              name: a.name,
              model: a.model,
              description: a.description,
            })),
          };
        },
      }),
      create_agent: tool({
        description:
          "Crea un nuevo agente administrado (persistente, reutilizable por la compañía). Úsalo SOLO si ningún agente existente sirve para la tarea. Devuelve el id del agente creado.",
        inputSchema: z.object({
          name: z.string().describe("Nombre corto, p. ej. 'Investigación de datos'"),
          model: z
            .enum(["claude-opus-4-8", "claude-sonnet-4-6", "claude-haiku-4-5"])
            .optional(),
          system: z.string().optional().describe("Instrucciones (system prompt) del agente"),
          enableTools: z
            .boolean()
            .optional()
            .describe("Habilitar el toolset del agente (bash, archivos, web). Por defecto sí."),
        }),
        execute: async ({ name, model, system, enableTools }) => {
          const agent = await createAgent({
            name,
            model: model ?? "claude-opus-4-8",
            system,
            enableTools: enableTools !== false,
            owner: "company",
          });
          return { id: agent.id, name: agent.name, model: agent.model };
        },
      }),
      start_session: tool({
        description:
          "Inicia una sesión en vivo de un agente para ejecutar una tarea. Primero obtén el agentId con list_agents (o create_agent). La interfaz mostrará una tarjeta con la ejecución en tiempo real.",
        inputSchema: z.object({
          agentId: z.string().describe("El id del agente a ejecutar (de list_agents o create_agent)"),
          task: z.string().describe("La instrucción concreta para el agente en esta sesión"),
        }),
        execute: async ({ agentId, task }) => {
          const started = await startSession({ agentId, task });
          return {
            sessionId: started.sessionId,
            agentName: started.agentName,
            environmentId: started.environmentId,
            status: started.status,
          };
        },
      }),
      get_session_status: tool({
        description: "Consulta el estado actual de una sesión por su sessionId.",
        inputSchema: z.object({ sessionId: z.string() }),
        execute: async ({ sessionId }) => {
          const s = await getSession(sessionId);
          return { status: s.status, title: s.title, agentName: s.agentName };
        },
      }),
      get_session_result: tool({
        description:
          "Lee el resultado/transcripción de un agente en una sesión (sus mensajes). Úsalo cuando el usuario pregunte algo sobre lo que un agente investigó, encontró o produjo. Pasa el sessionId de esa sesión (lo tienes del resultado de start_session).",
        inputSchema: z.object({ sessionId: z.string() }),
        execute: async ({ sessionId }) => {
          const r = await getSessionResult(sessionId);
          return {
            status: r.status,
            agentName: r.agentName,
            result: r.text,
            truncated: r.truncated,
          };
        },
      }),
      list_sessions: tool({
        description:
          "Lista las sesiones recientes del workspace (de CUALQUIER hilo o momento). Úsalo cuando el usuario pregunte por una tarea/sesión que NO se inició en esta conversación (otra anterior, de otro hilo, o que quedó pendiente). Devuelve id, título, agente, estado y fecha; luego usa get_session_result con el sessionId para leer su resultado.",
        inputSchema: z.object({
          limit: z
            .number()
            .int()
            .min(1)
            .max(50)
            .optional()
            .describe("Máximo de sesiones a devolver (por defecto 20, más recientes primero)."),
          status: z
            .enum(["running", "idle", "rescheduling", "terminated"])
            .optional()
            .describe("Filtrar por estado."),
        }),
        execute: async ({ limit, status }) => {
          let sessions = await listSessions();
          if (status) sessions = sessions.filter((s) => s.status === status);
          sessions = sessions.slice(0, limit ?? 20);
          return {
            count: sessions.length,
            sessions: sessions.map((s) => ({
              id: s.id,
              title: s.title,
              agentName: s.agentName,
              status: s.status,
              createdAt: s.createdAt,
            })),
          };
        },
      }),
    },
  });

  return result.toUIMessageStreamResponse({ sendReasoning: true });
}
