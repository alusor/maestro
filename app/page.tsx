import { Workspace } from "@/components/workspace";
import { listAgents, listSessions } from "@/lib/managed-agents";
import type { AgentSummary, SessionSummary } from "@/lib/types";

// Always run at request time so the listados reflect live workspace state.
export const dynamic = "force-dynamic";

function describeError(e: unknown): string {
  if (e instanceof Error) {
    const status = (e as { status?: number }).status;
    if (status === 401) return "La API key es inválida o fue revocada (401).";
    if (status === 403)
      return "La API key no tiene permiso. ¿El workspace tiene habilitado el beta de Managed Agents? (403)";
    return e.message;
  }
  return "Error desconocido al conectar con el API de Claude.";
}

export default async function Page() {
  let agents: AgentSummary[] = [];
  let sessions: SessionSummary[] = [];
  let connectionError: string | null = null;

  if (!process.env.ANTHROPIC_API_KEY) {
    connectionError =
      "Falta ANTHROPIC_API_KEY. Agrégala en .env.local y reinicia el servidor.";
  } else {
    try {
      [agents, sessions] = await Promise.all([listAgents(), listSessions()]);
    } catch (e) {
      connectionError = describeError(e);
    }
  }

  return (
    <Workspace
      initialAgents={agents}
      initialSessions={sessions}
      connectionError={connectionError}
    />
  );
}
