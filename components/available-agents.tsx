"use client";

import { useState } from "react";
import type { AgentSummary } from "@/lib/types";
import { BotIcon, EmptyState, SectionHeader } from "@/components/ui";

export function AvailableAgents({
  agents,
  onArchived,
}: {
  agents: AgentSummary[];
  onArchived?: (agentId: string) => void;
}) {
  const [archiving, setArchiving] = useState<string | null>(null);

  async function archive(agent: AgentSummary) {
    if (archiving) return;
    const ok = window.confirm(
      `¿Archivar "${agent.name}"?\n\nEs permanente y no se puede deshacer: el agente deja de estar disponible para nuevas sesiones (las sesiones existentes siguen). Los agentes no se pueden borrar, solo archivar.`,
    );
    if (!ok) return;
    setArchiving(agent.id);
    try {
      const res = await fetch(`/api/agents/${encodeURIComponent(agent.id)}/archive`, {
        method: "POST",
      });
      if (res.ok) onArchived?.(agent.id);
    } catch {
      // surfaced on next refresh; keep UI responsive
    } finally {
      setArchiving(null);
    }
  }

  return (
    <section>
      <SectionHeader title="Agentes disponibles" count={agents.length} />
      {agents.length === 0 ? (
        <EmptyState
          icon={<BotIcon />}
          title="Aún no hay agentes"
          hint="Crea tu primer agente arriba. Quedará disponible para que todo el equipo lo reutilice."
        />
      ) : (
        <ul className="flex flex-col gap-2">
          {agents.map((agent) => (
            <li
              key={agent.id}
              className="group rounded-xl border border-border bg-surface p-3 transition-colors hover:border-primary/40"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-surface-muted text-primary">
                    <BotIcon width={16} height={16} />
                  </span>
                  <span className="text-sm font-medium text-foreground">{agent.name}</span>
                </div>
                <span className="rounded-md bg-surface-muted px-1.5 py-0.5 font-mono text-[11px] text-muted">
                  {agent.model}
                </span>
              </div>
              {agent.description && (
                <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-muted">
                  {agent.description}
                </p>
              )}
              <div className="mt-2 flex items-center justify-between gap-3 text-[11px] text-muted">
                <span>
                  {agent.toolCount} herramienta{agent.toolCount === 1 ? "" : "s"}
                  {agent.owner ? ` · ${agent.owner}` : ""}
                </span>
                <button
                  type="button"
                  onClick={() => archive(agent)}
                  disabled={archiving === agent.id}
                  className="opacity-0 transition-opacity hover:text-red-600 group-hover:opacity-100 disabled:opacity-50"
                >
                  {archiving === agent.id ? "Archivando…" : "Archivar"}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
