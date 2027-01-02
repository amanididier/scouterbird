import { useSyncExternalStore } from "react";

export type Role = "user" | "assistant";
export type Message = { id: string; role: Role; content: string; demo?: boolean; error?: boolean; model?: string };
export type Conversation = { id: string; title: string; messages: Message[]; updatedAt: number };
export type NoteAttachment = { id: string; name: string; type: "image" | "document"; dataUrl?: string; text?: string };
export type Note = { id: string; title: string; content: string; project: string; attachments: NoteAttachment[]; updatedAt: number; pinned: boolean };
export type ProviderId = "lovable" | "demo" | "gemini" | "grok" | "openai" | "anthropic" | "deepseek" | "groq" | "mistral" | "openrouter" | "together" | "openai-compatible";
export type ShortcutAction = "open" | "close" | "newConversation" | "focusInput" | "copyLatest";

export type Settings = {
  onboarded: boolean; provider: ProviderId; model: string; customEndpoint?: string; streaming: boolean;
  theme: "light" | "dark" | "system"; glassMode: boolean; composerWidth: number;
  position: "bottom-center" | "bottom-left" | "bottom-right"; reducedMotion: boolean;
  appAwareness: boolean; selectedText: boolean; screenCapture: boolean; reviewContext: boolean; fullPageContext: boolean;
  launchAtStartup: boolean; shortcutsPaused: boolean; shortcuts: Record<ShortcutAction, string>;
};

export const DEFAULT_SETTINGS: Settings = {
  onboarded: true, provider: "gemini", model: "gemini-3.8-flash", streaming: true,
  theme: "system", glassMode: false, composerWidth: 620, position: "bottom-center", reducedMotion: false,
  appAwareness: false, selectedText: true, screenCapture: false, reviewContext: true, fullPageContext: false,
  launchAtStartup: false, shortcutsPaused: false,
  shortcuts: { open: "Ctrl+Space", close: "Escape", newConversation: "Ctrl+Shift+N", focusInput: "Ctrl+L", copyLatest: "Ctrl+Shift+C" },
};

type State = { settings: Settings; conversations: Conversation[]; notes: Note[]; activeNoteId: string | null; activeId: string | null; composerOpen: boolean };
const KEY = "scouterbird:v2";
let state: State = { settings: DEFAULT_SETTINGS, conversations: [], notes: [], activeNoteId: null, activeId: null, composerOpen: false };
let loaded = false;
let storageListenerInstalled = false;
const listeners = new Set<() => void>();

function applyPersistedState(p: Partial<State>) {
  state = {
    ...state,
    settings: { ...DEFAULT_SETTINGS, ...p.settings, shortcuts: { ...DEFAULT_SETTINGS.shortcuts, ...p.settings?.shortcuts } },
    conversations: Array.isArray(p.conversations) ? p.conversations : [],
    notes: Array.isArray(p.notes) ? p.notes : [],
    activeNoteId: p.activeNoteId ?? null,
    activeId: p.activeId ?? null,
  };
}

function load() {
  if (loaded || typeof window === "undefined") return;
  loaded = true;
  try {
    const raw = localStorage.getItem(KEY) ?? localStorage.getItem("scouterbird:v1");
    if (raw) applyPersistedState(JSON.parse(raw) as Partial<State>);
  } catch {
    /* Keep the in-memory workspace available if stored data is damaged. */
  }
  if (!storageListenerInstalled) {
    storageListenerInstalled = true;
    // Tauri creates separate WebViews for the main workspace and composer.
    // Their localStorage writes are shared, but each WebView has its own JS
    // store instance. Apply sibling-window updates without writing them back.
    window.addEventListener("storage", (event) => {
      if (event.key !== KEY || !event.newValue) return;
      try {
        applyPersistedState(JSON.parse(event.newValue) as Partial<State>);
        listeners.forEach((listener) => listener());
      } catch {
        /* Ignore malformed cross-window updates; keep the last valid state. */
      }
    });
  }
}
function persist() {
  try {
    if (typeof window !== "undefined") localStorage.setItem(KEY, JSON.stringify({
      settings: state.settings, conversations: state.conversations, notes: state.notes,
      activeNoteId: state.activeNoteId, activeId: state.activeId,
    }));
  } catch {
    /* Storage quota or browser privacy mode must not crash the app. */
  }
}
export function setState(fn: (s: State) => State) {
  load(); state = fn(state); persist(); listeners.forEach((l) => l());
}
const serverState = state;
export function useStore<T>(sel: (s: State) => T): T {
  return useSyncExternalStore((l) => { load(); listeners.add(l); queueMicrotask(l); return () => listeners.delete(l); },
    () => { load(); return sel(state); }, () => sel(serverState));
}
export const getState = () => { load(); return state; };
export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
export function updateSettings(patch: Partial<Settings>) { setState((s) => ({ ...s, settings: { ...s.settings, ...patch } })); }
export function openComposer(open = true) { setState((s) => ({ ...s, composerOpen: open })); }
export function newConversation() { setState((s) => ({ ...s, activeId: null })); }
export function continueConversation(id: string) { setState((s) => ({ ...s, activeId: id, composerOpen: true })); }
export function renameConversation(id: string, title: string) { setState((s) => ({ ...s, conversations: s.conversations.map((c) => c.id === id ? { ...c, title } : c) })); }
export function deleteConversation(id: string) { setState((s) => ({ ...s, conversations: s.conversations.filter((c) => c.id !== id), activeId: s.activeId === id ? null : s.activeId })); }
export function clearHistory() { setState((s) => ({ ...s, conversations: [], activeId: null })); }
export function saveNote(note: Note) {
  setState((s) => ({ ...s, notes: [note, ...s.notes.filter((n) => n.id !== note.id)], activeNoteId: note.id }));
}
export function createNote() {
  const note: Note = { id: uid(), title: "Untitled", content: "", project: "", attachments: [], updatedAt: Date.now(), pinned: false };
  setState((s) => ({ ...s, notes: [note, ...s.notes], activeNoteId: note.id }));
  return note.id;
}
export function deleteNote(id: string) {
  setState((s) => ({ ...s, notes: s.notes.filter((n) => n.id !== id), activeNoteId: s.activeNoteId === id ? null : s.activeNoteId }));
}
export function selectNote(id: string | null) { setState((s) => ({ ...s, activeNoteId: id })); }
export function toggleNotePin(id: string) { setState((s) => ({ ...s, notes: s.notes.map((n) => n.id === id ? { ...n, pinned: !n.pinned } : n) })); }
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
  const seen = new Map<string, ShortcutAction>(); const out: ShortcutAction[] = [];
  for (const [a, c] of Object.entries(shortcuts) as [ShortcutAction, string][]) {
    const k = c.toLowerCase(); if (seen.has(k)) out.push(a); else seen.set(k, a);
  }
  return out;
}
