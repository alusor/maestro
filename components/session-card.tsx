"use client";

import { useEffect, useRef, useState } from "react";
import { Markdown } from "@/components/markdown";
import {
  BotIcon,
  ChevronDownIcon,
  cn,
  ExpandIcon,
  SendIcon,
  Spinner,
  XIcon,
} from "@/components/ui";
import { useSessionStream } from "@/components/use-session-stream";

const STATUS_META: Record<string, { label: string; dot: string }> = {
  connecting: { label: "Conectando…", dot: "bg-zinc-300" },
  running: { label: "En ejecución", dot: "bg-primary" },
  idle: { label: "En espera", dot: "bg-amber-500" },
  rescheduling: { label: "Reprogramando", dot: "bg-blue-500" },
  terminated: { label: "Terminada", dot: "bg-zinc-400" },
  unknown: { label: "—", dot: "bg-zinc-300" },
};

export function SessionCard({
  sessionId,
  agentName,
  onComplete,
}: {
  sessionId: string;
  agentName: string | null;
  onComplete?: (info: { sessionId: string; agentName: string | null }) => void;
}) {
  // `epoch` reopens the SSE stream after we send a follow-up: the stream closes
  // on the prior turn's terminal idle, so we bump it to follow the new turn.
  const [epoch, setEpoch] = useState(0);
  const s = useSessionStream(sessionId, epoch);

  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);

  async function send() {
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true);
    setSendError(null);
    try {
      const res = await fetch(
        `/api/sessions/${encodeURIComponent(sessionId)}/messages`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text }),
        },
      );
      if (!res.ok) {
        const j = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(j.error ?? "No se pudo enviar el mensaje.");
      }
      setDraft("");
      setEpoch((e) => e + 1); // reconnect to follow the new turn
    } catch (e) {
      setSendError(e instanceof Error ? e.message : "Error al enviar.");
    } finally {
      setSending(false);
    }
  }

  // Fire once when this session reaches a terminal state, so the parent can
  // drop a "task complete" notice into the main thread.
  const fired = useRef(false);
  useEffect(() => {
    if (s.done && !fired.current) {
      fired.current = true;
      onComplete?.({ sessionId, agentName });
    }
  }, [s.done, onComplete, sessionId, agentName]);

  const [collapsed, setCollapsed] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);

  useEffect(() => {
    if (!fullscreen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setFullscreen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [fullscreen]);

  const meta = STATUS_META[s.status] ?? STATUS_META.unknown;
  const live = !s.done && (s.status === "running" || s.status === "connecting");
  const hasResult = s.messages.length > 0;
  const usage =
    s.tokensIn > 0 || s.tokensOut > 0 ? `↑${s.tokensIn} ↓${s.tokensOut} tok` : "";

  return (
    <>
      <div className="my-2 w-full rounded-xl border border-border bg-surface-muted/60 p-3">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            className="flex min-w-0 items-center gap-2 text-left"
            aria-label={collapsed ? "Expandir" : "Colapsar"}
          >
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-surface text-primary">
              <BotIcon width={14} height={14} />
            </span>
            <span className="truncate text-sm font-medium text-foreground">
              {agentName ?? "Agente"}
            </span>
            <ChevronDownIcon
              width={14}
              height={14}
              className={cn(
                "shrink-0 text-muted transition-transform",
                collapsed && "-rotate-90",
              )}
            />
          </button>
          <div className="flex shrink-0 items-center gap-2.5">
            <span className="inline-flex items-center gap-1.5 text-xs text-muted">
              {live && <Spinner className="text-primary" />}
              <span className={cn("h-1.5 w-1.5 rounded-full", meta.dot)} />
              {s.done ? "Completado" : meta.label}
            </span>
            {hasResult && (
              <button
                type="button"
                onClick={() => setFullscreen(true)}
                className="text-muted transition-colors hover:text-foreground"
                aria-label="Ver en pantalla completa"
                title="Pantalla completa"
              >
                <ExpandIcon width={15} height={15} />
              </button>
            )}
          </div>
        </div>

        {!collapsed && (
          <>
            {s.thinking && <p className="mt-2 text-xs italic text-muted">Pensando…</p>}
            {s.currentTool && !s.thinking && (
              <p className="mt-2 text-xs text-muted">
                Usando herramienta: <span className="font-medium">{s.currentTool}</span>
              </p>
            )}
            {hasResult && (
              <div className="mt-2 max-h-80 overflow-y-auto border-t border-border pt-2">
                <div className="flex flex-col gap-2">
                  {s.messages.map((m) => (
                    <div key={m.id} className="text-sm text-foreground">
                      <Markdown>{m.text}</Markdown>
                    </div>
                  ))}
                </div>
              </div>
            )}
            {s.error && <p className="mt-2 text-xs text-red-600">{s.error}</p>}
            <div className="mt-2 flex items-center gap-3 text-[11px] text-muted">
              <span className="font-mono">{sessionId.slice(0, 16)}…</span>
              {usage && <span>{usage}</span>}
            </div>
            {s.status !== "terminated" && (
              <Composer
                draft={draft}
                setDraft={setDraft}
                send={send}
                sending={sending}
                error={sendError}
              />
            )}
          </>
        )}
      </div>

      {fullscreen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          onClick={() => setFullscreen(false)}
        >
          <div
            className="flex max-h-[88vh] w-full max-w-3xl flex-col rounded-2xl border border-border bg-surface shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2 border-b border-border px-5 py-3">
              <div className="flex items-center gap-2">
                <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-surface-muted text-primary">
                  <BotIcon width={16} height={16} />
                </span>
                <div>
                  <p className="text-sm font-semibold text-foreground">
                    {agentName ?? "Agente"}
                  </p>
                  <p className="text-xs text-muted">
                    {s.done ? "Completado" : meta.label}
                    {usage ? ` · ${usage}` : ""}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setFullscreen(false)}
                className="text-muted transition-colors hover:text-foreground"
                aria-label="Cerrar"
              >
                <XIcon />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto px-6 py-5">
              {hasResult ? (
                <div className="flex flex-col gap-4">
                  {s.messages.map((m) => (
                    <div key={m.id} className="text-[15px] leading-relaxed text-foreground">
                      <Markdown>{m.text}</Markdown>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-sm text-muted">Sin resultado todavía.</p>
              )}
            </div>
            {s.status !== "terminated" && (
              <div className="px-6 pb-3">
                <Composer
                  draft={draft}
                  setDraft={setDraft}
                  send={send}
                  sending={sending}
                  error={sendError}
                />
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}

function Composer({
  draft,
  setDraft,
  send,
  sending,
  error,
}: {
  draft: string;
  setDraft: (v: string) => void;
  send: () => void;
  sending: boolean;
  error: string | null;
}) {
  return (
    <div className="mt-2 border-t border-border pt-2">
      {error && <p className="mb-1.5 text-xs text-red-600">{error}</p>}
      <div className="flex items-end gap-2">
        <textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              send();
            }
          }}
          rows={1}
          placeholder="Responde al agente…"
          className="max-h-32 min-h-[38px] flex-1 resize-none rounded-lg border border-border bg-surface px-2.5 py-2 text-sm outline-none focus:border-primary"
        />
        <button
          type="button"
          onClick={send}
          disabled={!draft.trim() || sending}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
          aria-label="Enviar mensaje al agente"
        >
          {sending ? (
            <Spinner className="text-primary-foreground" />
          ) : (
            <SendIcon width={15} height={15} />
          )}
        </button>
      </div>
    </div>
  );
}
