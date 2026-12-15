import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState, type ReactNode } from "react";
import { z } from "zod";
import { toast } from "sonner";
import { Switch } from "@/components/ui/switch";
import { LogoMark } from "@/components/brand/Logo";
import { getVersion } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import { disable as disableAutostart, enable as enableAutostart, isEnabled as isAutostartEnabled } from "@tauri-apps/plugin-autostart";
import { deleteGeminiKey, hasGeminiKey, isTauri, saveGeminiKey, streamAI } from "@/lib/ai";
import { cn } from "@/lib/utils";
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
  return <Row title={title} {...(sub ? { sub } : {})}><Switch aria-label={title} checked={!!v} onCheckedChange={(c) => updateSettings({ [k]: c } as Partial<Settings>)} /></Row>;
}
function Seg<T extends string>({ value, options, onChange }: { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="inline-flex rounded-lg border border-border p-0.5 text-xs">
      {options.map(([v, l]) => <button key={v} onClick={() => onChange(v)} className={cn("rounded-md px-2.5 py-1", v === value ? "bg-secondary font-medium" : "text-muted-foreground")}>{l}</button>)}
    </div>
  );
}

const PROVIDERS = [
  { id: "gemini", name: "Google Gemini", sub: "Gemini 3.8 Flash · Your key stays in Windows Credential Manager.", ready: true },
  { id: "lovable", name: "Lovable AI", sub: "Hosted AI gateway for the web preview.", ready: true },
  { id: "demo", name: "Demo mode", sub: "Deterministic, clearly labelled sample responses.", ready: true },
] as const;

function AiTab() {
  const s = useStore((x) => x.settings);
  const desktop = isTauri();
  const [status, setStatus] = useState<"idle" | "testing" | "ok" | "fail">("idle");
  const [keyValue, setKeyValue] = useState("");
  const [keySaved, setKeySaved] = useState(false);
  const [keyBusy, setKeyBusy] = useState(false);

  useEffect(() => {
    if (desktop) {
      void hasGeminiKey().then(setKeySaved).catch(() => setKeySaved(false));
      if (s.provider !== "gemini" && s.provider !== "demo") updateSettings({ provider: "gemini", model: "gemini-3.8-flash" });
    } else if (s.provider === "gemini" || s.provider === "openai-compatible") {
      updateSettings({ provider: "lovable", model: "openai/gpt-6-astra" });
    }
  }, [desktop, s.provider]);

  async function saveKey() {
    if (!keyValue.trim()) return;
    setKeyBusy(true);
    try {
      await saveGeminiKey(keyValue.trim());
      setKeyValue("");
      setKeySaved(true);
      updateSettings({ provider: "gemini", model: "gemini-3.8-flash" });
      setStatus("idle");
      toast.success("Gemini key saved securely in Windows Credential Manager.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save the Gemini key.");
    } finally {
      setKeyBusy(false);
    }
  }

  async function removeKey() {
    setKeyBusy(true);
    try {
      await deleteGeminiKey();
      setKeySaved(false);
      setKeyValue("");
      setStatus("idle");
      toast.success("Gemini key removed from Windows Credential Manager.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not remove the Gemini key.");
    } finally {
      setKeyBusy(false);
    }
  }

  async function test() {
    if (s.provider === "demo") { setStatus("ok"); return; }
    setStatus("testing");
    const controller = new AbortController();
    try {
      let answer = "";
      for await (const chunk of streamAI({
        messages: [{ id: "connection-test", role: "user", content: "Reply with exactly: OK" }],
        context: "",
        provider: s.provider,
        model: s.provider === "gemini" ? "gemini-3.8-flash" : s.model,
        signal: controller.signal,
      })) answer += chunk;
      if (!answer.trim()) throw new Error("The provider returned an empty response.");
      setStatus("ok");
      toast.success("AI connection verified.");
    } catch (error) {
      setStatus("fail");
      toast.error(error instanceof Error ? error.message : "Couldn't reach the AI provider.");
    }
  }

  const visibleProviders = PROVIDERS.filter((provider) =>
    desktop ? provider.id !== "lovable" : provider.id !== "gemini"
  );

  return (
    <div>
      <div className="grid gap-2">
        {visibleProviders.map((p) => (
          <button key={p.id} onClick={() => {
            updateSettings(p.id === "gemini"
              ? { provider: "gemini", model: "gemini-3.8-flash" }
              : p.id === "lovable"
                ? { provider: "lovable", model: "openai/gpt-6-astra" }
                : { provider: "demo" });
            setStatus("idle");
          }} className={cn("flex items-center justify-between rounded-xl border px-4 py-3 text-left", s.provider === p.id ? "border-ring bg-accent" : "border-border")}>
            <span><span className="block text-sm font-medium">{p.name}</span><span className="text-xs text-muted-foreground">{p.sub}</span></span>
            {s.provider === p.id && <span className="text-[11px] font-medium">Selected</span>}
          </button>
        ))}
      </div>

      {desktop && (
        <section className="mt-6 rounded-xl border border-border p-4">
          <div className="text-sm font-medium">Gemini API key</div>
          <p className="mt-1 text-xs text-muted-foreground">Saved in Windows Credential Manager, not in your notes or conversation storage. ScouterBird sends it directly to Google's Gemini API when you chat.</p>
          <input
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={keyValue}
            onChange={(event) => setKeyValue(event.target.value)}
            placeholder={keySaved ? "A key is saved — enter a new key to replace it" : "Paste your Gemini API key"}
            aria-label="Gemini API key"
            className="mt-3 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-hidden focus:border-ring"
          />
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button disabled={!keyValue.trim() || keyBusy} onClick={() => void saveKey()} className="rounded-full bg-primary px-3.5 py-2 text-xs font-medium text-primary-foreground disabled:opacity-50">{keyBusy ? "Saving…" : "Save key securely"}</button>
            {keySaved && <button disabled={keyBusy} onClick={() => void removeKey()} className="rounded-full border border-border px-3.5 py-2 text-xs disabled:opacity-50">Remove saved key</button>}
            <span className="text-xs text-muted-foreground">{keySaved ? "Key saved" : "No key saved yet"}</span>
          </div>
        </section>
      )}

      <div className="mt-6">
        <Row title="Model" sub={s.provider === "gemini" ? "Fixed, verified Gemini model ID" : s.provider === "demo" ? "Simulated responses" : "Web preview gateway"}>
          <span className="text-sm font-medium">{s.provider === "gemini" ? "gemini-3.8-flash" : s.provider === "demo" ? "Demo" : "GPT-6 Astra"}</span>
        </Row>
        <Toggle k="streaming" title="Stream responses" sub="Show answers as they arrive." />
        <Row title="Connection" sub={{ idle: "Not tested yet", testing: "Testing…", ok: "Connected", fail: "Connection failed — see the error message" }[status]}>
          <button onClick={() => void test()} disabled={status === "testing"} className="rounded-full border border-border px-3 py-1.5 text-xs hover:bg-secondary disabled:opacity-50">Test connection</button>
        </Row>
        <Row title="Usage" sub={s.provider === "gemini" ? "Usage and quotas are managed by Google for your API key." : "Web preview provider usage."}><span className="text-xs text-muted-foreground">Provider dashboard</span></Row>
      </div>
    </div>
  );
}

const ACTIONS: [ShortcutAction, string][] = [["open", "Open composer"], ["close", "Close composer"], ["newConversation", "New conversation"], ["focusInput", "Focus input"], ["copyLatest", "Copy latest response"]];

function ShortcutsTab() {
  const sc = useStore((s) => s.settings.shortcuts);
  const paused = useStore((s) => s.settings.shortcutsPaused);
  const [rec, setRec] = useState<ShortcutAction | null>(null);
  const conflicts = findConflicts(sc);
  useEffect(() => {
    if (!isTauri()) return;
    void invoke("configure_global_shortcut", { shortcut: sc.open, paused }).catch((error) => {
      toast.error(error instanceof Error ? error.message : "Could not register the global shortcut.");
    });
  }, [sc.open, paused]);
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
      <div className="my-4 rounded-xl border border-border p-4">
        <div className="text-sm font-medium">Browser awareness</div>
        <p className="mt-1 text-xs leading-5 text-muted-foreground">Open tab titles and URLs are synced by the browser companion. Page contents are only read after you explicitly scan tabs. Continuous screen capture and active-app content reading are not enabled in this release.</p>
      </div>
      <Row title="Conversation history" sub="Delete every conversation stored on this device.">
        <button className="rounded-full border border-destructive px-3 py-1.5 text-xs text-destructive" onClick={() => { clearHistory(); toast.success("History cleared"); }}>Clear history</button>
      </Row>
    </div>
  );
}

function AutostartSetting() {
  const saved = useStore((s) => s.settings.launchAtStartup);
  const [enabled, setEnabled] = useState(saved);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!isTauri()) return;
    void isAutostartEnabled().then((value) => {
      setEnabled(value);
      updateSettings({ launchAtStartup: value });
    }).catch(() => setEnabled(false));
  }, []);

  async function change(value: boolean) {
    if (!isTauri()) {
      toast.error("Launch at startup is available in the installed desktop app.");
      return;
    }
    setBusy(true);
    try {
      if (value) await enableAutostart();
      else await disableAutostart();
      setEnabled(value);
      updateSettings({ launchAtStartup: value });
      toast.success(value ? "ScouterBird will launch when Windows starts." : "ScouterBird will no longer launch at startup.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not update the startup setting.");
    } finally {
      setBusy(false);
    }
  }

  return <Row title="Launch at startup" sub="Start ScouterBird automatically when you sign in to Windows."><Switch checked={enabled} disabled={busy || !isTauri()} onCheckedChange={(value) => void change(value)} /></Row>;
}

function GeneralTab() {
  return (
    <div>
      <AutostartSetting />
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

function UpdateCheck() {
  const [current, setCurrent] = useState("0.2.0");
  const [latest, setLatest] = useState<{ tag_name: string; html_url: string; name?: string } | null>(null);
  const [status, setStatus] = useState("Checking for updates…");

  async function check() {
    setStatus("Checking for updates…");
    try {
      const currentVersion = isTauri() ? await getVersion() : "0.2.0";
      setCurrent(currentVersion);
      const response = await fetch("https://api.github.com/repos/amanididier/scouterbird/releases/latest", {
        headers: { Accept: "application/vnd.github+json" },
      });
      if (response.status === 404) {
        setLatest(null);
        setStatus("No public release yet. New releases will be checked here automatically.");
        return;
      }
      if (!response.ok) throw new Error("GitHub release check failed.");
      const release = await response.json() as { tag_name: string; html_url: string; name?: string };
      setLatest(release);
      const numbers = (value: string) => value.replace(/^v/, "").split(".").map((part) => Number.parseInt(part, 10) || 0);
      const a = numbers(release.tag_name);
      const b = numbers(currentVersion);
      let comparison = 0;
      for (let index = 0; index < Math.max(a.length, b.length); index++) {
        if ((a[index] ?? 0) !== (b[index] ?? 0)) {
          comparison = (a[index] ?? 0) > (b[index] ?? 0) ? 1 : -1;
          break;
        }
      }
      setStatus(comparison > 0 ? "A newer ScouterBird release is available." : "You're using the latest published version.");
    } catch {
      setStatus("Couldn't check right now. Check your internet connection and try again.");
    }
  }

  useEffect(() => { void check(); }, []);

  return (
    <div className="mt-7 w-full border-t border-border pt-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="text-sm font-medium">Software updates</div>
          <p className="mt-1 text-xs text-muted-foreground">Installed version: {current}</p>
          <p className="mt-1 text-xs text-muted-foreground">{status}</p>
        </div>
        <button onClick={() => void check()} className="rounded-full border border-border px-3 py-1.5 text-xs hover:bg-secondary">Check now</button>
      </div>
      {latest && <div className="mt-3 flex items-center justify-between gap-3 rounded-lg bg-secondary/60 px-3 py-2">
        <span className="text-xs font-medium">{latest.name || latest.tag_name}</span>
        <a href={latest.html_url} target="_blank" rel="noreferrer" className="text-xs font-medium text-link underline underline-offset-2">View release</a>
      </div>}
    </div>
  );
}

function AboutTab() {
  return (
    <div className="flex flex-col items-start">
      <LogoMark className="h-14 w-14 text-foreground" />
      <h2 className="mt-4 text-lg font-semibold">ScouterBird</h2>
      <p className="text-xs text-muted-foreground">Version 0.2.0 · Windows desktop</p>
      <p className="mt-4 max-w-md text-sm text-muted-foreground">A universal AI companion that comes to you, across every app on your desktop. Conversations and settings stay on this device.</p>
      <UpdateCheck />
    </div>
  );
}
