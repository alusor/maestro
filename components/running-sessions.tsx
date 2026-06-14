"use client";

import { useState } from "react";
import type { SessionSummary } from "@/lib/types";
import { ActivityIcon, cn, EmptyState, SectionHeader, StatusBadge } from "@/components/ui";
import { SessionCard } from "@/components/session-card";

export function RunningSessions({ sessions }: { sessions: SessionSummary[] }) {
  const [expanded, setExpanded] = useState<string | null>(null);

  return (
    <section>
      <SectionHeader title="Agentes corriendo" count={sessions.length} />
      {sessions.length === 0 ? (
        <EmptyState
          icon={<ActivityIcon />}
          title="No hay sesiones activas"
          hint="Cuando inicies un agente desde la conversación, aparecerá aquí. Toca una sesión para ver su detalle en vivo."
        />
      ) : (
        <ul className="flex flex-col gap-2">
          {sessions.map((session) => {
            const open = expanded === session.id;
            return (
              <li key={session.id} className="overflow-hidden rounded-xl border border-border bg-surface">
                <button
                  type="button"
                  onClick={() => setExpanded(open ? null : session.id)}
                  className="flex w-full flex-col gap-1.5 p-3 text-left transition-colors hover:bg-surface-muted"
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-sm font-medium text-foreground">
                      {session.title || session.agentName || "Sesión sin título"}
                    </span>
                    <StatusBadge status={session.status} />
                  </div>
                  <div className="flex items-center justify-between gap-2 text-[11px] text-muted">
                    <span className="flex items-center gap-2">
                      {session.agentName && <span>{session.agentName}</span>}
                      {session.owner && <span>· {session.owner}</span>}
                    </span>
                    <span className={cn("transition-transform", open && "rotate-180")}>⌄</span>
                  </div>
                </button>
                {open && (
                  <div className="border-t border-border bg-surface-muted/40 px-2 pb-2">
                    <SessionCard sessionId={session.id} agentName={session.agentName} />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
