import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState, type ReactNode } from "react";
import { z } from "zod";
import { invoke } from "@tauri-apps/api/core";
import { toast } from "sonner";
import { Switch } from "@/components/ui/switch";
import { LogoMark } from "@/components/brand/Logo";
import { cn } from "@/lib/utils";
import { deleteGeminiKey, hasGeminiKey, isTauri, saveGeminiKey, streamAI } from "@/lib/ai";
import {
  clearHistory, DEFAULT_SETTINGS, eventToCombo, findConflicts, openComposer, setState, uid, updateSettings, useStore,
  type Settings, type ShortcutAction,
} from "@/lib/store";

const TABS = ["ai", "shortcuts", "appearance", "context", "general", "testing", "about"] as const;
const LABEL: Record<(typeof TABS)[number], string> = { ai: "AI provider", shortcuts: "Shortcuts", appearance: "Appearance", context: "Context & privacy", general: "General", testing: "Test lab", about: "About" };

export const Route = createFileRoute("/settings")({
  validateSearch: z.object({ tab: z.string().optional() }),
  head: () => ({
    meta: [
      { title: "Settings — ScouterBird" },
      { name: "description", content: "Configure ScouterBird's AI provider, shortcuts, appearance and privacy." },
      { property: "og:title", content: "Settings — ScouterBird" },
      { property: "og:description", content: "Configure ScouterBird's AI provider, shortcuts, appearance and privacy." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: SettingsPage,
});

function SettingsPage() {
  const { tab: raw } = Route.useSearch();
  const tab = (TABS as readonly string[]).includes(raw ?? "") ? (raw as (typeof TABS)[number]) : "ai";
  return (
    <div className="mx-auto max-w-3xl px-6 py-12">
      <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
      <nav className="mt-6 flex gap-1 overflow-x-auto border-b border-border text-sm">
        {TABS.map((t) => (
          <Link key={t} to="/settings" search={{ tab: t }} className={cn("-mb-px shrink-0 border-b-2 px-3 py-2", t === tab ? "border-foreground font-medium" : "border-transparent text-muted-foreground hover:text-foreground")}>{LABEL[t]}</Link>
        ))}
      </nav>
      <div className="mt-8">
        {tab === "ai" && <AiTab />}
        {tab === "shortcuts" && <ShortcutsTab />}
        {tab === "appearance" && <AppearanceTab />}
        {tab === "context" && <ContextTab />}
        {tab === "general" && <GeneralTab />}
        {tab === "testing" && <TestingTab />}
        {tab === "about" && <AboutTab />}
      </div>
    </div>
  );
}

function Row({ title, sub, children }: { title: string; sub?: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4 border-b border-border py-4 last:border-0">
      <div className="min-w-0"><div className="text-sm font-medium">{title}</div>{sub && <div className="mt-0.5 text-xs text-muted-foreground">{sub}</div>}</div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}
function Toggle({ k, title, sub }: { k: keyof Settings; title: string; sub?: string }) {
  const v = useStore((s) => s.settings[k]);
  return <Row title={title} {...(sub ? { sub } : {})}><Switch aria-label={title} checked={!!v} onCheckedChange={(checked) => { updateSettings({ [k]: checked } as Partial<Settings>); if (k === "launchAtStartup" && isTauri()) void invoke("set_autostart", { enabled: checked }).catch((error) => { updateSettings({ launchAtStartup: !checked }); toast.error(String(error)); }); }} /></Row>;
}
function Seg<T extends string>({ value, options, onChange }: { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="inline-flex rounded-lg border border-border p-0.5 text-xs">
      {options.map(([v, l]) => <button key={v} onClick={() => onChange(v)} className={cn("rounded-md px-2.5 py-1", v === value ? "bg-secondary font-medium" : "text-muted-foreground")}>{l}</button>)}
    </div>
  );
}

const PROVIDERS = [
  { id: "lovable", name: "Lovable AI", sub: "GPT-6 Astra through the Lovable AI Gateway. No key needed.", ready: true },
  { id: "demo", name: "Demo mode", sub: "Deterministic, clearly labelled sample responses.", ready: true },
  { id: "gemini", name: "Google Gemini", sub: "Bring your own key — securely stored in the OS keychain.", ready: true },
  { id: "openai-compatible", name: "OpenAI-compatible", sub: "Any provider with an OpenAI-style API — desktop app only.", ready: false },
] as const;

function AiTab() {
  const s = useStore((x) => x.settings);
  const [status, setStatus] = useState<"idle" | "testing" | "ok" | "fail">("idle");
  const [apiKey, setApiKey] = useState("");
  const [hasKey, setHasKey] = useState(false);
  const [saving, setSaving] = useState(false);
  useEffect(() => { void hasGeminiKey().then(setHasKey).catch(() => setHasKey(false)); }, []);
  async function saveKey() {
    setSaving(true);
    try { await saveGeminiKey(apiKey); setHasKey(true); setApiKey(""); toast.success("Gemini key saved in your system keychain."); }
    catch (e) { toast.error(e instanceof Error ? e.message : String(e)); }
    finally { setSaving(false); }
  }
  async function removeKey() {
    try { await deleteGeminiKey(); setHasKey(false); toast.success("Gemini key removed from the system keychain."); }
    catch (e) { toast.error(e instanceof Error ? e.message : String(e)); }
  }
  async function test() {
    if (s.provider === "demo") { setStatus("ok"); return; }
    setStatus("testing");
    const controller = new AbortController();
    try {
      const gen = streamAI({ messages: [{ id: "provider-test", role: "user", content: "Reply with exactly: ScouterBird connection successful." }], context: "", provider: s.provider, model: s.model, signal: controller.signal });
      let result = "";
      for await (const chunk of gen) result += chunk;
      setStatus(result.trim() ? "ok" : "fail");
    } catch { setStatus("fail"); }
  }
  return (
    <div>
      <div className="grid gap-2">
        {PROVIDERS.map((p) => (
          <button key={p.id} disabled={!p.ready} onClick={() => { updateSettings({ provider: p.id, ...(p.id === "gemini" ? { model: "gemini-2.5-flash" } : p.id === "lovable" ? { model: "openai/gpt-6-astra" } : {}) }); setStatus("idle"); }}
            className={cn("flex items-center justify-between rounded-xl border px-4 py-3 text-left disabled:opacity-50", s.provider === p.id ? "border-ring bg-accent" : "border-border")}>
            <span><span className="block text-sm font-medium">{p.name}</span><span className="text-xs text-muted-foreground">{p.sub}</span></span>
            {!p.ready && <span className="text-[11px] text-muted-foreground">Coming later</span>}
          </button>
        ))}
      </div>
      {s.provider === "gemini" && (
        <div className="mt-5 rounded-xl border border-border p-4">
          <div className="text-sm font-medium">Gemini API key</div>
          <p className="mt-1 text-xs text-muted-foreground">{isTauri() ? "Your key is stored in Windows Credential Manager or macOS Keychain. It is not saved in conversation storage." : "Secure key storage is available in the installed desktop app, not the browser preview."}</p>
          <label className="mt-3 block text-xs font-medium" htmlFor="gemini-key">API key</label>
          <input id="gemini-key" type="password" autoComplete="off" value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder={hasKey ? "A key is already saved. Enter a new one to replace it." : "Paste your Gemini API key"} className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-ring" />
          <div className="mt-3 flex items-center gap-2">
            <button disabled={!apiKey.trim() || saving || !isTauri()} onClick={() => void saveKey()} className="rounded-full bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground disabled:opacity-40">{saving ? "Saving…" : hasKey ? "Replace key" : "Save key securely"}</button>
            {hasKey && <button onClick={() => void removeKey()} className="rounded-full border border-border px-3 py-1.5 text-xs">Remove key</button>}
            <span className="ml-auto text-xs text-muted-foreground">{hasKey ? "Key saved" : "No key saved"}</span>
          </div>
          <label className="mt-4 block text-xs font-medium" htmlFor="gemini-model">Gemini model ID</label>
          <input id="gemini-model" value={s.model} onChange={(e) => updateSettings({ model: e.target.value })} className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-ring" />
        </div>
      )}
      <div className="mt-6">
        <Row title="Model" sub={s.provider === "demo" ? "Simulated responses" : s.model}><span className="text-sm">{s.provider === "demo" ? "Demo" : s.provider === "gemini" ? "Gemini BYOK" : "Lovable AI"}</span></Row>
        <Toggle k="streaming" title="Stream responses" sub="Show answers as they arrive." />
        <Row title="Connection" sub={{ idle: "Not tested yet", testing: "Testing…", ok: "Connected", fail: "Connection failed — check provider, key and quota" }[status]}>
          <button onClick={() => void test()} disabled={status === "testing"} className="rounded-full border border-border px-3 py-1.5 text-xs hover:bg-secondary disabled:opacity-50">Test connection</button>
        </Row>
        <Row title="Lovable AI" sub="Uses the ScouterBird Lovable workspace integration for quick testing."><span className="text-xs text-muted-foreground">Workspace AI</span></Row>
        <Row title="Usage" sub="Provider usage and quotas depend on the selected provider."><span className="text-xs text-muted-foreground">Provider dashboard</span></Row>
      </div>
    </div>
  );
}

const ACTIONS: [ShortcutAction, string][] = [["open", "Open composer"], ["close", "Close composer"], ["newConversation", "New conversation"], ["focusInput", "Focus input"], ["copyLatest", "Copy latest response"]];

function ShortcutsTab() {
  const sc = useStore((s) => s.settings.shortcuts);
  const [rec, setRec] = useState<ShortcutAction | null>(null);
  const conflicts = findConflicts(sc);
  useEffect(() => {
    if (!rec) return;
    const h = (e: KeyboardEvent) => {
      e.preventDefault(); e.stopPropagation();
      const c = eventToCombo(e);
      if (c) { updateSettings({ shortcuts: { ...sc, [rec]: c } }); setRec(null); }
    };
    window.addEventListener("keydown", h, true);
    return () => window.removeEventListener("keydown", h, true);
  }, [rec, sc]);
  return (
    <div>
      {ACTIONS.map(([a, l]) => (
        <Row key={a} title={l} {...(conflicts.includes(a) ? { sub: "Conflicts with another shortcut" } : {})}>
          <button onClick={() => setRec(a)} className={cn("min-w-28 rounded-lg border px-3 py-1.5 font-mono text-xs", rec === a ? "border-ring bg-accent" : conflicts.includes(a) ? "border-destructive text-destructive" : "border-border")}>
            {rec === a ? "Press keys…" : sc[a]}
          </button>
        </Row>
      ))}
      <Toggle k="shortcutsPaused" title="Pause shortcuts" sub="Temporarily ignore the global shortcut." />
      <p className="mt-4 text-xs text-muted-foreground">Ctrl also matches ⌘ on macOS. ⌘ + Space is usually taken by Spotlight, so Ctrl + Space is the default on both.</p>
      <button className="mt-4 text-xs text-link" onClick={() => updateSettings({ shortcuts: DEFAULT_SETTINGS.shortcuts })}>Reset to defaults</button>
    </div>
  );
}

function AppearanceTab() {
  const s = useStore((x) => x.settings);
  return (
    <div>
      <Row title="Theme"><Seg value={s.theme} options={[["light", "Light"], ["dark", "Dark"], ["system", "System"]]} onChange={(theme) => updateSettings({ theme })} /></Row>
      <Row title="Composer width" sub={`${s.composerWidth}px`}>
        <input type="range" min={480} max={760} step={10} value={s.composerWidth} aria-label="Composer width" className="accent-[var(--link)]" onChange={(e) => updateSettings({ composerWidth: Number(e.target.value) })} />
      </Row>
      <Row title="Composer position"><Seg value={s.position} options={[["bottom-left", "Left"], ["bottom-center", "Centre"], ["bottom-right", "Right"]]} onChange={(position) => updateSettings({ position })} /></Row>
      <Toggle k="reducedMotion" title="Reduce motion" sub="Also follows your system's reduced-motion setting." />
    </div>
  );
}

function ContextTab() {
  return (
    <div>
      <Toggle k="selectedText" title="Selected-text capture" sub="Lets the + button add text you copied. Always shown before sending." />
      <Toggle k="appAwareness" title="Active app awareness" sub="Desktop app: tells the AI which app you're in, never its contents." />
      <Toggle k="screenCapture" title="Screen capture" sub="Desktop app: only when you explicitly ask. Never continuous." />
      <Toggle k="reviewContext" title="Review context before sending" />
      <Row title="Conversation history" sub="Delete every conversation stored on this device.">
        <button className="rounded-full border border-destructive px-3 py-1.5 text-xs text-destructive" onClick={() => { clearHistory(); toast.success("History cleared"); }}>Clear history</button>
      </Row>
    </div>
  );
}

function GeneralTab() {
  return (
    <div>
      <Toggle k="launchAtStartup" title="Launch at startup" sub="Applies in the Windows and macOS desktop app." />
      <Row title="Onboarding" sub="Show the introduction again."><button className="rounded-full border border-border px-3 py-1.5 text-xs" onClick={() => updateSettings({ onboarded: false })}>Restart</button></Row>
      <Row title="Reset settings"><button className="rounded-full border border-border px-3 py-1.5 text-xs" onClick={() => updateSettings({ ...DEFAULT_SETTINGS, onboarded: true })}>Reset</button></Row>
    </div>
  );
}

function TestingTab() {
  function seed() {
    const now = Date.now();
    const mk = (title: string, q: string, a: string, ago: number) => ({ id: uid(), title, updatedAt: now - ago, messages: [{ id: uid(), role: "user" as const, content: q }, { id: uid(), role: "assistant" as const, content: a, demo: true, model: "Demo provider" }] });
    setState((s) => ({ ...s, conversations: [mk("Reply to Sam's invitation", "Write a polite reply accepting this invitation", "> Hi Sam, thank you — I'd be glad to attend.", 3600e3), mk("Debounce helper", "Write a debounce function in TypeScript", "```ts\nconst debounce = () => {}\n```", 86400e3), ...s.conversations] }));
    toast.success("Sample conversations added");
  }
  const demo = (prompt: string) => { updateSettings({ provider: "demo" }); openComposer(true); toast.message(`Demo mode on — try: “${prompt}”`); };
  return (
    <div>
      <p className="mb-2 text-sm text-muted-foreground">Tools for checking the interface without a real provider. Simulated answers are always labelled.</p>
      <Row title="Sample conversations"><button className="rounded-full border border-border px-3 py-1.5 text-xs" onClick={seed}>Add samples</button></Row>
      <Row title="Streaming response" sub="Any prompt in demo mode."><button className="rounded-full border border-border px-3 py-1.5 text-xs" onClick={() => demo("Hello")}>Try</button></Row>
      <Row title="Code block response"><button className="rounded-full border border-border px-3 py-1.5 text-xs" onClick={() => demo("write code")}>Try</button></Row>
      <Row title="Error state" sub="Prompts containing “error” fail on purpose."><button className="rounded-full border border-border px-3 py-1.5 text-xs" onClick={() => demo("show an error")}>Try</button></Row>
      <Row title="Theme"><button className="rounded-full border border-border px-3 py-1.5 text-xs" onClick={() => updateSettings({ theme: document.documentElement.classList.contains("dark") ? "light" : "dark" })}>Toggle light / dark</button></Row>
    </div>
  );
}

function AboutTab() {
  return (
    <div className="flex flex-col items-start">
      <LogoMark className="h-14 w-14 text-foreground" />
      <h2 className="mt-4 text-lg font-semibold">ScouterBird</h2>
      <p className="text-xs text-muted-foreground">Version 0.1.0 · Web preview</p>
      <p className="mt-4 max-w-md text-sm text-muted-foreground">A universal AI companion that comes to you, across every app on your desktop. Conversations and settings stay on this device.</p>
    </div>
  );
}
