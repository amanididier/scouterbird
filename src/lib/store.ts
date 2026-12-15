import { useSyncExternalStore } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";

export type Role = "user" | "assistant";
export type Message = { id: string; role: Role; content: string; demo?: boolean; error?: boolean; model?: string };
export type Conversation = { id: string; title: string; messages: Message[]; updatedAt: number };
export type ProviderId = "lovable" | "demo" | "gemini" | "openai-compatible";
export type ShortcutAction = "open" | "close" | "newConversation" | "focusInput" | "copyLatest";

export type Settings = {
  onboarded: boolean;
  provider: ProviderId;
  model: string;
  streaming: boolean;
  theme: "light" | "dark" | "system";
  composerWidth: number;
  position: "bottom-center" | "bottom-left" | "bottom-right";
  reducedMotion: boolean;
  appAwareness: boolean;
  selectedText: boolean;
  screenCapture: boolean;
  reviewContext: boolean;
  launchAtStartup: boolean;
  shortcutsPaused: boolean;
  shortcuts: Record<ShortcutAction, string>;
};

export const DEFAULT_SETTINGS: Settings = {
  onboarded: false,
  provider: "gemini",
  model: "gemini-2.5-flash",
  streaming: true,
  theme: "system",
  composerWidth: 520,
  position: "bottom-center",
  reducedMotion: false,
  appAwareness: false,
  selectedText: true,
  screenCapture: false,
  reviewContext: true,
  launchAtStartup: false,
  shortcutsPaused: false,
  shortcuts: {
    open: "Ctrl+Space",
    close: "Escape",
    newConversation: "Ctrl+Shift+N",
    focusInput: "Ctrl+L",
    copyLatest: "Ctrl+Shift+C",
  },
};

type State = { settings: Settings; conversations: Conversation[]; activeId: string | null; composerOpen: boolean };

const KEY = "scouterbird:v1";
let state: State = { settings: DEFAULT_SETTINGS, conversations: [], activeId: null, composerOpen: false };
let loaded = false;
let storageListenerAttached = false;
const listeners = new Set<() => void>();

function load() {
  if (loaded || typeof window === "undefined") return;
  loaded = true;
  if (!storageListenerAttached) {
    storageListenerAttached = true;
    window.addEventListener("storage", (event) => {
      if (event.key !== KEY || !event.newValue) return;
      try {
        const p = JSON.parse(event.newValue) as Partial<State>;
        state = { ...state, settings: { ...DEFAULT_SETTINGS, ...p.settings, provider: "gemini", model: p.settings?.provider === "gemini" ? (p.settings.model ?? "gemini-2.5-flash") : "gemini-2.5-flash", shortcuts: { ...DEFAULT_SETTINGS.shortcuts, ...p.settings?.shortcuts } }, conversations: p.conversations ?? [], activeId: p.activeId ?? null };
        listeners.forEach((listener) => listener());
      } catch { /* ignore invalid cross-window state */ }
    });
  }
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const p = JSON.parse(raw) as Partial<State>;
      state = {
        ...state,
        settings: { ...DEFAULT_SETTINGS, ...p.settings, provider: "gemini", model: p.settings?.provider === "gemini" ? (p.settings.model ?? "gemini-2.5-flash") : "gemini-2.5-flash", shortcuts: { ...DEFAULT_SETTINGS.shortcuts, ...p.settings?.shortcuts } },
        conversations: p.conversations ?? [],
        activeId: p.activeId ?? null,
      };
    }
  } catch {
    /* corrupted storage: start fresh */
  }
}

function persist() {
  localStorage.setItem(KEY, JSON.stringify({ settings: state.settings, conversations: state.conversations, activeId: state.activeId }));
}

export function setState(fn: (s: State) => State) {
  load();
  state = fn(state);
  persist();
  listeners.forEach((l) => l());
}

const serverState = state;
export function useStore<T>(sel: (s: State) => T): T {
  return useSyncExternalStore(
    (l) => {
      load();
      listeners.add(l);
      queueMicrotask(l);
      return () => listeners.delete(l);
    },
    () => {
      load();
      return sel(state);
    },
    () => sel(serverState),
  );
}
export const getState = () => {
  load();
  return state;
};

export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);

export function updateSettings(patch: Partial<Settings>) {
  setState((s) => ({ ...s, settings: { ...s.settings, ...patch } }));
}
export function openComposer(open = true) {
  setState((s) => ({ ...s, composerOpen: open }));
  if (isTauri()) void invoke("set_composer_visible", { visible: open }).catch(() => undefined);
}
export function newConversation() {
  setState((s) => ({ ...s, activeId: null }));
}
export function continueConversation(id: string) {
  setState((s) => ({ ...s, activeId: id, composerOpen: true }));
  if (isTauri()) void invoke("set_composer_visible", { visible: true }).catch(() => undefined);
}
export function renameConversation(id: string, title: string) {
  setState((s) => ({ ...s, conversations: s.conversations.map((c) => (c.id === id ? { ...c, title } : c)) }));
}
export function deleteConversation(id: string) {
  setState((s) => ({ ...s, conversations: s.conversations.filter((c) => c.id !== id), activeId: s.activeId === id ? null : s.activeId }));
}
export function clearHistory() {
  setState((s) => ({ ...s, conversations: [], activeId: null }));
}

/** Upsert messages into a conversation; creates one when id is null. Returns the id. */
export function writeMessages(id: string | null, messages: Message[]): string {
  const cid = id ?? uid();
  setState((s) => {
    const existing = s.conversations.find((c) => c.id === cid);
    const title = existing?.title ?? (messages[0]?.content.slice(0, 48) || "New conversation");
    const conv: Conversation = { id: cid, title, messages, updatedAt: Date.now() };
    return { ...s, activeId: cid, conversations: [conv, ...s.conversations.filter((c) => c.id !== cid)] };
  });
  return cid;
}

/** Shortcut matching: "Ctrl+Shift+N" etc. Ctrl also matches Cmd on macOS. */
export function matchShortcut(e: KeyboardEvent, combo: string): boolean {
  const parts = combo.split("+").map((p) => p.trim().toLowerCase());
  const key = parts[parts.length - 1] ?? "";
  const want = (m: string) => parts.includes(m);
  const ctrl = e.ctrlKey || e.metaKey;
  if (want("ctrl") !== ctrl || want("shift") !== e.shiftKey || want("alt") !== e.altKey) return false;
  const k = e.key === " " ? "space" : e.key.toLowerCase();
  return k === key;
}

export function eventToCombo(e: KeyboardEvent): string | null {
  if (["Control", "Shift", "Alt", "Meta"].includes(e.key)) return null;
  const mods = [e.ctrlKey || e.metaKey ? "Ctrl" : "", e.altKey ? "Alt" : "", e.shiftKey ? "Shift" : ""].filter(Boolean);
  const k = e.key === " " ? "Space" : e.key.length === 1 ? e.key.toUpperCase() : e.key;
  return [...mods, k].join("+");
}

export function findConflicts(shortcuts: Record<ShortcutAction, string>): ShortcutAction[] {
  const seen = new Map<string, ShortcutAction>();
  const out: ShortcutAction[] = [];
  for (const [a, c] of Object.entries(shortcuts) as [ShortcutAction, string][]) {
    const k = c.toLowerCase();
    if (seen.has(k)) out.push(a);
    else seen.set(k, a);
  }
  return out;
}
