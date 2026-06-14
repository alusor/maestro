// Client-only thread storage (localStorage). Each conversation ("thread") keeps
// its own message history; the legacy single-conversation key is migrated into
// the first thread so nothing is lost. Real persistence (Mongo) lands later.

import type { UIMessage } from "ai";

export type ThreadMeta = {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
};

const INDEX_KEY = "maestro.threads";
const ACTIVE_KEY = "maestro.activeThread";
const LEGACY_KEY = "maestro.chat";
const threadKey = (id: string) => `maestro.thread.${id}`;

function uid(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `t_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  }
}

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // quota / serialization — ignore
  }
}

export function deriveTitle(messages: UIMessage[]): string {
  const firstUser = messages.find((m) => m.role === "user");
  if (firstUser) {
    const text = firstUser.parts
      .map((p) => (p.type === "text" ? p.text : ""))
      .join(" ")
      .trim();
    if (text) return text.length > 48 ? `${text.slice(0, 48)}…` : text;
  }
  return "Conversación nueva";
}

export function loadThreads(): ThreadMeta[] {
  return [...read<ThreadMeta[]>(INDEX_KEY, [])].sort((a, b) => b.updatedAt - a.updatedAt);
}

function saveThreads(list: ThreadMeta[]): void {
  write(INDEX_KEY, list);
}

export function loadMessages(id: string): UIMessage[] {
  return read<UIMessage[]>(threadKey(id), []);
}

export function saveMessages(id: string, messages: UIMessage[]): void {
  write(threadKey(id), messages);
  const list = read<ThreadMeta[]>(INDEX_KEY, []);
  const now = Date.now();
  const idx = list.findIndex((t) => t.id === id);
  if (idx >= 0) {
    list[idx] = { ...list[idx], title: deriveTitle(messages), updatedAt: now };
  } else {
    list.push({ id, title: deriveTitle(messages), createdAt: now, updatedAt: now });
  }
  saveThreads(list);
}

export function getActiveThreadId(): string | null {
  try {
    return localStorage.getItem(ACTIVE_KEY);
  } catch {
    return null;
  }
}

export function setActiveThreadId(id: string): void {
  try {
    localStorage.setItem(ACTIVE_KEY, id);
  } catch {
    // ignore
  }
}

export function createThread(): ThreadMeta {
  const now = Date.now();
  const meta: ThreadMeta = {
    id: uid(),
    title: "Conversación nueva",
    createdAt: now,
    updatedAt: now,
  };
  const list = read<ThreadMeta[]>(INDEX_KEY, []);
  list.push(meta);
  saveThreads(list);
  write(threadKey(meta.id), []);
  setActiveThreadId(meta.id);
  return meta;
}

/**
 * Ensure at least one thread exists. On first run, migrate the legacy single
 * conversation (`maestro.chat`) into thread #1 so existing history is preserved.
 */
export function initThreads(): { threads: ThreadMeta[]; activeId: string } {
  let list = read<ThreadMeta[]>(INDEX_KEY, []);

  if (list.length === 0) {
    const legacy = read<UIMessage[]>(LEGACY_KEY, []);
    const now = Date.now();
    const meta: ThreadMeta = {
      id: uid(),
      title: legacy.length ? deriveTitle(legacy) : "Conversación nueva",
      createdAt: now,
      updatedAt: now,
    };
    list = [meta];
    saveThreads(list);
    write(threadKey(meta.id), legacy);
    setActiveThreadId(meta.id);
    try {
      localStorage.removeItem(LEGACY_KEY);
    } catch {
      // ignore
    }
  }

  let activeId = getActiveThreadId();
  if (!activeId || !list.some((t) => t.id === activeId)) {
    activeId = loadThreads()[0]?.id ?? list[0].id;
    setActiveThreadId(activeId);
  }

  return { threads: loadThreads(), activeId };
}
