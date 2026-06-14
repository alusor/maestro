"use client";

import { useState, type FormEvent } from "react";
import type { AgentSummary } from "@/lib/types";
import { cn, PlusIcon, SectionHeader, Spinner } from "@/components/ui";

const MODELS = [
  { id: "claude-opus-4-8", label: "Opus 4.8 — máxima capacidad" },
  { id: "claude-sonnet-4-6", label: "Sonnet 4.6 — equilibrado" },
  { id: "claude-haiku-4-5", label: "Haiku 4.5 — rápido" },
];

export function CreateAgentBox({
  onCreated,
  disabled,
}: {
  onCreated: (agent: AgentSummary) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [model, setModel] = useState(MODELS[0].id);
  const [system, setSystem] = useState("");
  const [enableTools, setEnableTools] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim() || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/agents", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name, model, system, enableTools }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error ?? "No se pudo crear el agente.");
      onCreated(data.agent as AgentSummary);
      setName("");
      setSystem("");
      setOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error al crear el agente.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section className="rounded-2xl border border-border bg-surface p-4">
      <SectionHeader
        title="Crear nuevo agente"
        action={
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            disabled={disabled}
            className={cn(
              "flex h-7 w-7 items-center justify-center rounded-lg border border-border text-muted transition-colors hover:bg-surface-muted",
              "disabled:cursor-not-allowed disabled:opacity-50",
              open && "rotate-45",
            )}
            aria-label={open ? "Cerrar" : "Crear agente"}
          >
            <PlusIcon />
          </button>
        }
      />

      {!open ? (
        <p className="text-xs leading-relaxed text-muted">
          Define un agente reutilizable (modelo, instrucciones, herramientas). Quedará disponible
          para todo el equipo.
        </p>
      ) : (
        <form onSubmit={handleSubmit} className="flex flex-col gap-3">
          <label className="flex flex-col gap-1">
            <span className="text-xs font-medium text-foreground">Nombre</span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Investigación de datos"
              className="rounded-lg border border-border bg-surface-muted px-3 py-2 text-sm outline-none focus:border-primary"
            />
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-xs font-medium text-foreground">Modelo</span>
            <select
              value={model}
              onChange={(e) => setModel(e.target.value)}
              className="rounded-lg border border-border bg-surface-muted px-3 py-2 text-sm outline-none focus:border-primary"
            >
              {MODELS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-xs font-medium text-foreground">Instrucciones (system)</span>
            <textarea
              value={system}
              onChange={(e) => setSystem(e.target.value)}
              rows={3}
              placeholder="Eres un agente de investigación de datos…"
              className="resize-none rounded-lg border border-border bg-surface-muted px-3 py-2 text-sm outline-none focus:border-primary"
            />
          </label>

          <label className="flex items-center gap-2 text-xs text-foreground">
            <input
              type="checkbox"
              checked={enableTools}
              onChange={(e) => setEnableTools(e.target.checked)}
              className="h-3.5 w-3.5 accent-[var(--primary)]"
            />
            Habilitar herramientas del agente (bash, archivos, web…)
          </label>

          {error && <p className="text-xs text-red-600">{error}</p>}

          <button
            type="submit"
            disabled={submitting || !name.trim()}
            className="flex items-center justify-center gap-2 rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {submitting && <Spinner />}
            {submitting ? "Creando…" : "Crear agente"}
          </button>
        </form>
      )}
    </section>
  );
}
