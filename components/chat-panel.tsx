"use client";

import { memo, useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";
import { Markdown } from "@/components/markdown";
import { SessionCard } from "@/components/session-card";
import { cn, PlusIcon, SendIcon, SparklesIcon, StopIcon } from "@/components/ui";
import {
  createThread,
  initThreads,
  loadMessages,
  loadThreads,
  saveMessages,
  setActiveThreadId,
  type ThreadMeta,
} from "@/lib/threads";

const SUGGESTIONS = [
  "¿Qué agentes tengo disponibles?",
  "Quiero investigar la retención de pacientes este trimestre.",
  "Prepárame un resumen ejecutivo de un tema.",
];

function hasVisibleContent(message: UIMessage): boolean {
  return message.parts.some(
    (p) =>
      (p.type === "text" && p.text.trim().length > 0) ||
      (p.type === "reasoning" && p.text.trim().length > 0) ||
      p.type === "dynamic-tool" ||
      p.type.startsWith("tool-"),
  );
}

export function ChatPanel({ onTurnComplete }: { onTurnComplete?: () => void }) {
  const [input, setInput] = useState("");
  const { messages, sendMessage, status, error, stop, regenerate, setMessages } =
    useChat({
      transport: new DefaultChatTransport({ api: "/api/chat" }),
      experimental_throttle: 50,
    });

  const busy = status === "submitted" || status === "streaming";

  const [threads, setThreads] = useState<ThreadMeta[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);

  // When a turn settles, tell the parent to refresh the right rail — a chat
  // create_agent / start_session won't otherwise show there until the next poll.
  const turnWasBusy = useRef(false);
  useEffect(() => {
    if (status === "submitted" || status === "streaming") {
      turnWasBusy.current = true;
    } else if (status === "ready" && turnWasBusy.current) {
      turnWasBusy.current = false;
      onTurnComplete?.();
    }
  }, [status, onTurnComplete]);

  // Initialize threads on mount (migrates the legacy single conversation into
  // thread #1 so existing history is kept) and load the active thread.
  const hydrated = useRef(false);
  useEffect(() => {
    if (hydrated.current) return;
    hydrated.current = true;
    const { threads: list, activeId: id } = initThreads();
    setThreads(list);
    setActiveId(id);
    const saved = loadMessages(id);
    if (saved.length > 0) setMessages(saved);
  }, [setMessages]);

  // Persist the ACTIVE thread once a turn settles (skip partial streams).
  // External-system sync only — no setState here (avoids cascading renders).
  useEffect(() => {
    if (busy || !activeId) return;
    saveMessages(activeId, messages);
  }, [messages, busy, activeId]);
  const last = messages[messages.length - 1];
  const showThinking =
    busy && (!last || last.role !== "assistant" || !hasVisibleContent(last));

  // Stick to the bottom while streaming, unless the user scrolled up to read.
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);

  function handleScroll() {
    const el = scrollRef.current;
    if (!el) return;
    stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  }

  useEffect(() => {
    if (!stickRef.current) return;
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, showThinking]);

  // When a session finishes, drop a "task complete" notice into the thread.
  // Deduped by message id (`notice-<sessionId>`), so it survives reloads and
  // never doubles up (chat card vs rail card, or rehydrated history).
  const handleSessionComplete = useCallback(
    ({ sessionId, agentName }: { sessionId: string; agentName: string | null }) => {
      setMessages((prev) => {
        const noticeId = `notice-${sessionId}`;
        if (prev.some((m) => m.id === noticeId)) return prev;
        const notice = {
          id: noticeId,
          role: "assistant",
          parts: [
            {
              type: "text",
              text: `✅ El agente «${agentName ?? "agente"}» terminó su tarea. El resultado quedó en su tarjeta.`,
            },
          ],
        } as UIMessage;
        // Place the notice right after the turn that STARTED this session (where
        // its card lives), so it stays in context and at a stable position across
        // reloads — instead of jumping to the end of the conversation.
        const startIdx = prev.findIndex((m) =>
          m.parts.some(
            (p) =>
              p.type === "tool-start_session" &&
              (p as { output?: { sessionId?: string } }).output?.sessionId === sessionId,
          ),
        );
        if (startIdx === -1) return [...prev, notice];
        let insertAt = startIdx + 1;
        while (insertAt < prev.length && prev[insertAt].id.startsWith("notice-")) {
          insertAt += 1;
        }
        return [...prev.slice(0, insertAt), notice, ...prev.slice(insertAt)];
      });
    },
    [setMessages],
  );

  function flushActive() {
    if (activeId && !busy) saveMessages(activeId, messages);
  }

  function switchThread(id: string) {
    if (!id || id === activeId || busy) return;
    flushActive();
    setActiveId(id);
    setActiveThreadId(id);
    setMessages(loadMessages(id));
    setThreads(loadThreads());
    stickRef.current = true;
  }

  function newThread() {
    if (busy) return;
    flushActive();
    const t = createThread();
    setActiveId(t.id);
    setMessages([]);
    setThreads(loadThreads());
    setInput("");
    stickRef.current = true;
  }

  function submit(text: string) {
    const trimmed = text.trim();
    if (!trimmed || busy) return;
    sendMessage({ text: trimmed });
    setInput("");
    stickRef.current = true;
    // Optimistically name a fresh thread from its first message (the stored
    // title is recomputed from messages when the turn settles).
    if (activeId) {
      const title = trimmed.length > 48 ? `${trimmed.slice(0, 48)}…` : trimmed;
      setThreads((prev) =>
        prev.map((t) =>
          t.id === activeId && t.title === "Conversación nueva" ? { ...t, title } : t,
        ),
      );
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    submit(input);
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-surface">
      <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-3">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold tracking-tight text-foreground">Conversación</h2>
          <p className="truncate text-xs text-muted">Hilo conductor — orquesta a tus agentes</p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {threads.length > 0 && (
            <select
              value={activeId ?? ""}
              onChange={(e) => switchThread(e.target.value)}
              disabled={busy}
              aria-label="Cambiar de conversación"
              className="max-w-[160px] rounded-lg border border-border bg-surface-muted px-2 py-1.5 text-xs text-foreground outline-none focus:border-primary disabled:opacity-50"
            >
              {threads.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.title || "Conversación"}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            onClick={newThread}
            disabled={busy}
            title="Nueva conversación"
            className="flex h-8 shrink-0 items-center gap-1 rounded-lg border border-border px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-surface-muted disabled:cursor-not-allowed disabled:opacity-50"
          >
            <PlusIcon width={14} height={14} />
            Nueva
          </button>
        </div>
      </div>

      <div ref={scrollRef} onScroll={handleScroll} className="flex-1 overflow-y-auto px-5 py-4">
        {messages.length === 0 ? (
          <EmptyChat onPick={submit} />
        ) : (
          <div className="mx-auto flex max-w-2xl flex-col gap-4">
            {messages.map((m) => (
              <MessageBubble key={m.id} message={m} onSessionComplete={handleSessionComplete} />
            ))}
            {showThinking && <ThinkingBubble />}
          </div>
        )}
      </div>

      <div className="border-t border-border px-5 py-3">
        {error && (
          <div className="mx-auto mb-2 flex max-w-2xl items-center justify-between gap-2 text-xs text-red-600">
            <span>Ocurrió un error al responder.</span>
            <button
              type="button"
              onClick={() => regenerate()}
              className="font-medium underline underline-offset-2"
            >
              Reintentar
            </button>
          </div>
        )}
        <form onSubmit={handleSubmit} className="mx-auto flex max-w-2xl items-end gap-2">
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                submit(input);
              }
            }}
            rows={1}
            placeholder="Escribe tu mensaje…"
            className="max-h-40 min-h-[44px] flex-1 resize-none rounded-xl border border-border bg-surface-muted px-3 py-2.5 text-sm outline-none focus:border-primary"
          />
          {busy ? (
            <button
              type="button"
              onClick={() => stop()}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-border bg-surface text-foreground transition-colors hover:bg-surface-muted"
              aria-label="Detener"
            >
              <StopIcon width={16} height={16} />
            </button>
          ) : (
            <button
              type="submit"
              disabled={!input.trim()}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
              aria-label="Enviar"
            >
              <SendIcon />
            </button>
          )}
        </form>
      </div>
    </div>
  );
}

function EmptyChat({ onPick }: { onPick: (text: string) => void }) {
  return (
    <div className="mx-auto flex h-full max-w-md flex-col items-center justify-center gap-5 text-center">
      <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-surface-muted text-primary">
        <SparklesIcon width={24} height={24} />
      </div>
      <div>
        <h3 className="text-lg font-semibold tracking-tight text-foreground">
          ¿Qué quieres delegar?
        </h3>
        <p className="mt-1 text-sm text-muted">
          Describe una tarea o pregunta qué agentes tienes disponibles.
        </p>
      </div>
      <div className="flex flex-col items-center gap-2">
        {SUGGESTIONS.map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => onPick(s)}
            className="rounded-full border border-border bg-surface px-3 py-1.5 text-xs text-foreground transition-colors hover:border-primary/40"
          >
            {s}
          </button>
        ))}
      </div>
    </div>
  );
}

// Memoized: useChat keeps a stable ref for messages that didn't change, so only
// the streaming message (new ref) re-renders — settled bubbles are skipped.
const MessageBubble = memo(function MessageBubble({
  message,
  onSessionComplete,
}: {
  message: UIMessage;
  onSessionComplete?: (info: { sessionId: string; agentName: string | null }) => void;
}) {
  // User messages keep a bubble (right-aligned). Assistant/system messages have
  // NO bubble — text flows across the column for more space + easier reading.
  if (message.role === "user") {
    const text = message.parts.map((p) => (p.type === "text" ? p.text : "")).join("");
    return (
      <div className="flex justify-end">
        <div className="max-w-[85%] whitespace-pre-wrap rounded-2xl bg-primary px-4 py-2.5 text-sm leading-relaxed text-primary-foreground">
          {text}
        </div>
      </div>
    );
  }

  // Live agent cards render at the END (after the text), not mid-message.
  const cards = message.parts.flatMap((part) => {
    if (part.type !== "tool-start_session") return [];
    const p = part as {
      state?: string;
      output?: { sessionId?: string; agentName?: string | null };
    };
    if (p.state === "output-available" && p.output?.sessionId) {
      return [{ sessionId: p.output.sessionId, agentName: p.output.agentName ?? null }];
    }
    return [];
  });

  return (
    <div className="w-full text-sm leading-relaxed text-foreground">
      {message.parts.map((part, i) => {
        const key = `${message.id}:${part.type}:${i}`;
        if (part.type === "reasoning") {
          return part.text.trim() ? <ReasoningBlock key={key} text={part.text} /> : null;
        }
        if (part.type === "text") {
          return <Markdown key={key}>{part.text}</Markdown>;
        }
        if (part.type === "tool-start_session") {
          const p = part as { state?: string; errorText?: string };
          // The output-available card is rendered at the end (see `cards`).
          if (p.state === "output-available") return null;
          if (p.state === "output-error") {
            return <ToolChip key={key} name="start_session" done={false} error={p.errorText} />;
          }
          return <ToolChip key={key} name="start_session" done={false} />;
        }
        if (part.type === "dynamic-tool" || part.type.startsWith("tool-")) {
          const p = part as {
            type: string;
            toolName?: string;
            state?: string;
            output?: { count?: number };
          };
          const name =
            p.type === "dynamic-tool"
              ? p.toolName ?? "herramienta"
              : p.type.replace(/^tool-/, "");
          const done = p.state === "output-available";
          return <ToolChip key={key} name={name} done={done} count={p.output?.count} />;
        }
        return null;
      })}
      {cards.map((c) => (
        <SessionCard
          key={c.sessionId}
          sessionId={c.sessionId}
          agentName={c.agentName}
          onComplete={onSessionComplete}
        />
      ))}
    </div>
  );
});

const TOOL_LABELS: Record<string, { active: string; done: string }> = {
  list_agents: { active: "Consultando agentes", done: "Agentes consultados" },
  create_agent: { active: "Creando agente", done: "Agente creado" },
  start_session: { active: "Iniciando sesión", done: "Sesión iniciada" },
  get_session_status: { active: "Consultando estado", done: "Estado consultado" },
};

function ToolChip({
  name,
  done,
  count,
  error,
}: {
  name: string;
  done: boolean;
  count?: number;
  error?: string;
}) {
  const labels = TOOL_LABELS[name] ?? { active: name, done: name };
  const text = error
    ? `${labels.active}: error`
    : done
      ? `${labels.done}${typeof count === "number" ? ` · ${count}` : ""}`
      : `${labels.active}…`;
  return (
    <span
      className={cn(
        "my-1 flex w-fit items-center gap-1.5 rounded-lg border px-2 py-1 text-xs",
        error ? "border-red-300 bg-red-50 text-red-700" : "border-border bg-surface-muted text-muted",
      )}
    >
      <SparklesIcon width={13} height={13} />
      {text}
    </span>
  );
}

function ReasoningBlock({ text }: { text: string }) {
  return (
    <details className="mb-2 rounded-lg border border-border bg-surface-muted px-2.5 py-1.5 text-xs text-muted">
      <summary className="cursor-pointer select-none font-medium">Razonamiento</summary>
      <div className="mt-1.5 whitespace-pre-wrap leading-relaxed">{text}</div>
    </details>
  );
}

function ThinkingBubble() {
  return (
    <div className="flex items-center gap-1 py-2">
      <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-muted" />
      <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-muted [animation-delay:150ms]" />
      <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-muted [animation-delay:300ms]" />
    </div>
  );
}
