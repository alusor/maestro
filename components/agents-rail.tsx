import type { AgentSummary, SessionSummary } from "@/lib/types";
import { isActiveSession } from "@/lib/types";
import { AvailableAgents } from "@/components/available-agents";
import { ConnectionBanner } from "@/components/ui";
import { CreateAgentBox } from "@/components/create-agent-box";
import { RunningSessions } from "@/components/running-sessions";

export function AgentsRail({
  agents,
  sessions,
  connectionError,
  onAgentCreated,
  onAgentArchived,
}: {
  agents: AgentSummary[];
  sessions: SessionSummary[];
  connectionError: string | null;
  onAgentCreated: (agent: AgentSummary) => void;
  onAgentArchived: (agentId: string) => void;
}) {
  const active = sessions.filter(isActiveSession);

  return (
    <aside className="flex h-full w-full flex-col gap-4 overflow-y-auto border-l border-border bg-background px-4 py-5">
      {connectionError && <ConnectionBanner message={connectionError} />}
      <CreateAgentBox onCreated={onAgentCreated} disabled={!!connectionError} />
      <AvailableAgents agents={agents} onArchived={onAgentArchived} />
      <RunningSessions sessions={active} />
    </aside>
  );
}
