"use client";

import { useCallback, useEffect, useState } from "react";
import type { AgentSummary, SessionSummary } from "@/lib/types";
import { isActiveSession } from "@/lib/types";
import { AgentsRail } from "@/components/agents-rail";
import { ChatPanel } from "@/components/chat-panel";
import { TopBar } from "@/components/ui";

export function Workspace({
  initialAgents,
  initialSessions,
  connectionError,
}: {
  initialAgents: AgentSummary[];
  initialSessions: SessionSummary[];
  connectionError: string | null;
}) {
  const [agents, setAgents] = useState<AgentSummary[]>(initialAgents);
  const [sessions, setSessions] = useState<SessionSummary[]>(initialSessions);

  const refreshAgents = useCallback(async () => {
    try {
      const res = await fetch("/api/agents");
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data?.agents)) setAgents(data.agents as AgentSummary[]);
    } catch {
      // ignore transient errors
    }
  }, []);

  const refreshSessions = useCallback(async () => {
    try {
      const res = await fetch("/api/sessions");
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data?.sessions)) setSessions(data.sessions as SessionSummary[]);
    } catch {
      // ignore transient errors
    }
  }, []);

  // Refresh BOTH lists — a chat-driven create_agent/start_session changes both.
  const refreshAll = useCallback(() => {
    void refreshAgents();
    void refreshSessions();
  }, [refreshAgents, refreshSessions]);

  // Cheap polling for live state. Real-time SSE per session is on the cards.
  useEffect(() => {
    if (connectionError) return;
    const id = setInterval(refreshAll, 8000);
    return () => clearInterval(id);
  }, [connectionError, refreshAll]);

  const handleAgentCreated = useCallback((agent: AgentSummary) => {
    setAgents((prev) => [agent, ...prev.filter((a) => a.id !== agent.id)]);
  }, []);

  const handleAgentArchived = useCallback((agentId: string) => {
    setAgents((prev) => prev.filter((a) => a.id !== agentId));
  }, []);

  const activeCount = sessions.filter(isActiveSession).length;

  return (
    <div className="flex h-screen flex-col bg-background text-foreground">
      <TopBar
        connected={!connectionError}
        agentCount={agents.length}
        activeCount={activeCount}
      />
      <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[minmax(0,1fr)_400px]">
        <ChatPanel onTurnComplete={refreshAll} />
        <AgentsRail
          agents={agents}
          sessions={sessions}
          connectionError={connectionError}
          onAgentCreated={handleAgentCreated}
          onAgentArchived={handleAgentArchived}
        />
      </div>
    </div>
  );
}
