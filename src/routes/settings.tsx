import { createFileRoute, Link } from "@tanstack/react-router";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { z } from "zod";
import { toast } from "sonner";
import { Switch } from "@/components/ui/switch";
import { LogoMark } from "@/components/brand/Logo";
import { getVersion } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import { disable as disableAutostart, enable as enableAutostart, isEnabled as isAutostartEnabled } from "@tauri-apps/plugin-autostart";
import { deleteProviderKey, fetchGroqModels, hasProviderKey, isTauri, saveProviderKey, streamAI } from "@/lib/ai";
import { cn } from "@/lib/utils";
import {
  clearHistory, DEFAULT_SETTINGS, eventToCombo, findConflicts, openComposer, setState, uid, updateSettings, useStore,
  type Settings, type ShortcutAction, type ProviderId,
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

const PROVIDERS: { id: ProviderId; name: string; model: string; description: string }[] = [
  { id: "gemini", name: "Google Gemini", model: "gemini-3.8-flash", description: "Google's Gemini models" },
  { id: "lovable", name: "Lovable AI", model: "openai/gpt-6-astra", description: "Hosted gateway in the web preview" },
  { id: "grok", name: "Grok (xAI)", model: "grok-4.7", description: "Grok models from xAI" },
  { id: "openai", name: "OpenAI", model: "gpt-4.1-mini", description: "GPT models" },
  { id: "anthropic", name: "Anthropic Claude", model: "claude-3-5-haiku-latest", description: "Claude models" },
  { id: "deepseek", name: "DeepSeek", model: "deepseek-chat", description: "DeepSeek chat models" },
  { id: "groq", name: "Groq", model: "openai/gpt-oss-120b", description: "Fast hosted open models" },
  { id: "mistral", name: "Mistral", model: "mistral-small-latest", description: "Mistral models" },
  { id: "openrouter", name: "OpenRouter", model: "openrouter/auto", description: "Many models through one key" },
  { id: "together", name: "Together AI", model: "meta-llama/Llama-3.3-70B-Instruct-Turbo", description: "Open models hosted by Together" },
  { id: "openai-compatible", name: "Custom provider", model: "custom-model", description: "Any OpenAI-compatible API endpoint" },
  { id: "demo", name: "Demo mode", model: "Demo", description: "Simulated responses for interface testing" },
];

function AiTab() {
  const s = useStore((x) => x.settings);
  const desktop = isTauri();
  const [status, setStatus] = useState<"idle" | "testing" | "ok" | "fail">("idle");
  const [keyValue, setKeyValue] = useState("");
  const [keySaved, setKeySaved] = useState(false);
  const [keyBusy, setKeyBusy] = useState(false);
  const [groqModels, setGroqModels] = useState<string[]>([]);
  const [modelsBusy, setModelsBusy] = useState(false);
  const selected = PROVIDERS.find((provider) => provider.id === s.provider) ?? PROVIDERS[0]!;

  const refreshGroqModels = useCallback(async () => {
    setModelsBusy(true);
    try {
      const models = await fetchGroqModels();
      const ids = models.map((model) => model.id);
      setGroqModels(ids);
      if (ids.length && !ids.includes(s.model)) {
        updateSettings({ model: ids.includes("openai/gpt-oss-120b") ? "openai/gpt-oss-120b" : ids[0]! });
      }
      toast.success(`Loaded ${ids.length} available Groq chat models.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not load Groq models.");
    } finally { setModelsBusy(false); }
  }, [s.model]);

  useEffect(() => {
    if (!desktop) {
      if (s.provider !== "lovable" && s.provider !== "demo") updateSettings({ provider: "lovable", model: "openai/gpt-6-astra" });
      return;
    }
    if (s.provider === "lovable" || s.provider === "demo") return;
    setKeySaved(false);
    void hasProviderKey(s.provider).then(setKeySaved).catch(() => setKeySaved(false));
    setKeyValue("");
    setStatus("idle");
  }, [desktop, s.provider]);

  useEffect(() => {
    if (desktop && s.provider === "groq" && keySaved) void refreshGroqModels();
  }, [desktop, s.provider, keySaved, refreshGroqModels]);

  function chooseProvider(provider: typeof PROVIDERS[number]) {
    setKeySaved(false);
    setGroqModels([]);
    updateSettings({ provider: provider.id, model: provider.model });
    setStatus("idle");
  }

  async function saveKey() {
    if (!keyValue.trim()) return;
    setKeyBusy(true);
    try {
      await saveProviderKey(s.provider, keyValue.trim());
      setKeyValue("");
      setKeySaved(true);
      setStatus("idle");
      toast.success(`${selected.name} API key saved securely in your operating-system credential vault.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save the API key.");
    } finally { setKeyBusy(false); }
  }

  async function removeKey() {
    setKeyBusy(true);
    try {
      await deleteProviderKey(s.provider);
      setKeySaved(false);
      setKeyValue("");
      setStatus("idle");
      toast.success(`${selected.name} API key removed.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not remove the API key.");
    } finally { setKeyBusy(false); }
  }

  async function test() {
    if (s.provider === "demo") { setStatus("ok"); return; }
    setStatus("testing");
    const controller = new AbortController();
    try {
      let answer = "";
      for await (const chunk of streamAI({
        messages: [{ id: "connection-test", role: "user", content: "Reply with exactly: OK" }],
        context: "", provider: s.provider, model: s.model || selected.model,
        customEndpoint: s.customEndpoint, signal: controller.signal,
      })) answer += chunk;
      if (!answer.trim()) throw new Error("The provider returned an empty response.");
      setStatus("ok");
      toast.success(`${selected.name} connection verified.`);
    } catch (error) {
      setStatus("fail");
      toast.error(error instanceof Error ? error.message : "Couldn't reach the AI provider.");
    }
  }

  const visibleProviders = desktop ? PROVIDERS.filter((provider) => provider.id !== "lovable") : PROVIDERS.filter((provider) => provider.id === "lovable" || provider.id === "demo");

  return (
    <div>
      <div className="mb-4">
        <h2 className="text-sm font-semibold">Choose your AI provider</h2>
        <p className="mt-1 text-xs text-muted-foreground">Bring your own API key. Switch providers whenever you need to; conversations and notes stay on this device.</p>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        {visibleProviders.map((provider) => (
          <button key={provider.id} onClick={() => chooseProvider(provider)} className={cn("flex min-h-[76px] items-center justify-between gap-3 rounded-xl border px-4 py-3 text-left transition-colors", s.provider === provider.id ? "border-ring bg-accent" : "border-border hover:bg-secondary/50")}>
            <span className="min-w-0"><span className="block text-sm font-medium">{provider.name}</span><span className="mt-0.5 block text-xs text-muted-foreground">{provider.description}</span></span>
            {s.provider === provider.id && <span className="shrink-0 text-[11px] font-medium">Selected</span>}
          </button>
        ))}
      </div>
      {desktop && s.provider !== "demo" && (
        <section className="mt-6 rounded-xl border border-border p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-sm font-medium">{selected.name} API key</div>
            {s.provider === "groq" && <a href="https://console.groq.com/keys" target="_blank" rel="noreferrer" className="text-xs font-medium text-link underline underline-offset-2">Get a Groq API key</a>}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">Stored locally in Windows Credential Manager (or your operating-system keychain). ScouterBird sends requests directly to the provider; your key is not sent through a ScouterBird server.</p>
          <input type="password" autoComplete="off" spellCheck={false} value={keyValue} onChange={(event) => setKeyValue(event.target.value)} placeholder={keySaved ? "A key is saved — enter a new key to replace it" : `Paste your ${selected.name} API key`} aria-label={`${selected.name} API key`} className="mt-3 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-hidden focus:border-ring" />
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button disabled={!keyValue.trim() || keyBusy} onClick={() => void saveKey()} className="rounded-full bg-primary px-3.5 py-2 text-xs font-medium text-primary-foreground disabled:opacity-50">{keyBusy ? "Saving…" : "Save key securely"}</button>
            {keySaved && <button disabled={keyBusy} onClick={() => void removeKey()} className="rounded-full border border-border px-3.5 py-2 text-xs disabled:opacity-50">Remove saved key</button>}
            <span className="text-xs text-muted-foreground">{keySaved ? "Key saved securely" : "No key saved yet"}</span>
          </div>
        </section>
      )}
      {desktop && s.provider === "openai-compatible" && (
        <section className="mt-4 rounded-xl border border-border p-4">
          <label className="text-sm font-medium" htmlFor="custom-provider-endpoint">API base URL</label>
          <input id="custom-provider-endpoint" value={s.customEndpoint ?? ""} onChange={(event) => updateSettings({ customEndpoint: event.target.value })} placeholder="https://your-provider.example/v1" className="mt-2 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-hidden focus:border-ring" />
          <p className="mt-1 text-xs text-muted-foreground">HTTPS endpoint supporting OpenAI chat-completions streaming.</p>
        </section>
      )}
      <div className="mt-6">
        <Row title="Model ID" sub="Use any model ID supported by your selected provider.">
          <input value={s.model} onChange={(event) => updateSettings({ model: event.target.value })} aria-label="Model ID" className="w-56 max-w-[52vw] rounded-lg border border-border bg-background px-2.5 py-1.5 text-right text-xs outline-hidden focus:border-ring" />
        </Row>
        {s.provider === "groq" && keySaved && (
          <Row title="Available Groq models" sub={groqModels.length ? `${groqModels.length} active chat models found from your Groq account.` : "Load the models currently available to your API key."}>
            <div className="flex items-center gap-2">
              <select aria-label="Available Groq models" value={groqModels.includes(s.model) ? s.model : ""} onChange={(event) => event.target.value && updateSettings({ model: event.target.value })} className="max-w-52 rounded-lg border border-border bg-background px-2 py-1.5 text-xs">
                <option value="">Choose available model…</option>
                {groqModels.map((model) => <option key={model} value={model}>{model}</option>)}
              </select>
              <button onClick={() => void refreshGroqModels()} disabled={modelsBusy} className="rounded-full border border-border px-3 py-1.5 text-xs hover:bg-secondary disabled:opacity-50">{modelsBusy ? "Loading…" : "Refresh"}</button>
            </div>
          </Row>
        )}
        <Toggle k="streaming" title="Stream responses" sub="Show answers as they arrive." />
        <Row title="Connection" sub={{ idle: "Not tested yet", testing: "Testing…", ok: "Connected", fail: "Connection failed — see the error message" }[status]}>
          <button onClick={() => void test()} disabled={status === "testing"} className="rounded-full border border-border px-3 py-1.5 text-xs hover:bg-secondary disabled:opacity-50">Test connection</button>
        </Row>
      </div>
      {!desktop && <p className="mt-4 text-xs text-muted-foreground">Provider API keys are managed by the installed desktop app. The web preview uses Demo mode.</p>}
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
      <Row title="Theme" sub="Applies to the desktop workspace and summoned composer."><Seg value={s.theme} options={[["light", "Light"], ["dark", "Dark"], ["system", "System"]]} onChange={(theme) => updateSettings({ theme })} /></Row>
      <Toggle k="glassMode" title="Glass mode" sub="Adds refined, theme-aware translucency and blur to the floating composer. Works independently with Light, Dark or System theme." />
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
      <Toggle k="fullPageContext" title="Share full browser page content" sub="When you capture a chosen tab, include its full readable page text instead of the shorter default. The page is only shared when you capture it or ask ScouterBird to read it." />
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
  const [browserTest, setBrowserTest] = useState<"idle" | "testing" | "connected" | "failed">("idle");
  const [browserTabs, setBrowserTabs] = useState<{ id: number; title: string; url: string; active: boolean }[]>([]);
  const [browserClient, setBrowserClient] = useState("");
  const [browserCheckedAt, setBrowserCheckedAt] = useState("");
  const [browserError, setBrowserError] = useState("");

  async function testBrowserConnection() {
    if (!isTauri()) {
      setBrowserTest("failed");
      setBrowserError("This test requires the installed ScouterBird desktop app.");
      return;
    }
    setBrowserTest("testing");
    setBrowserError("");
    try {
      // This is a real desktop -> authenticated local HTTP bridge -> extension -> desktop round trip.
      // The command only succeeds when the extension returns its live tab list.
      const result = await invoke<{ tabs?: { id: number; title: string; url: string; active: boolean }[]; clientId?: string; error?: string }>("request_browser_action", {
        action: "list_tabs",
        tabId: null,
        clientId: null,
        goal: null,
      });
      if (result?.error) throw new Error(result.error);
      if (!result || !Array.isArray(result.tabs) || typeof result.clientId !== "string" || !result.clientId) {
        throw new Error("The extension replied, but did not return a valid browser identity and tab list.");
      }
      setBrowserTabs(result.tabs);
      setBrowserClient(result.clientId);
      setBrowserCheckedAt(new Date().toLocaleTimeString());
      setBrowserTest("connected");
      toast.success(`Browser connection verified. Received ${result.tabs.length} live tab(s).`);
    } catch (error) {
      setBrowserTabs([]);
      setBrowserClient("");
      setBrowserTest("failed");
      const message = error instanceof Error ? error.message : typeof error === "string" ? error : error && typeof error === "object" && "message" in error ? String((error as { message?: unknown }).message) : "No verified response was received from the browser extension.";
      setBrowserError(message);
      toast.error(message);
    }
  }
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
      <section className="mb-6 rounded-xl border border-border p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="text-sm font-semibold">Browser extension connection</div>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">Checks a real round trip through the authenticated local HTTP bridge and asks the installed browser extension for its current open tabs. A running desktop bridge alone does not count as connected.</p>
            <p className={cn("mt-2 text-xs font-medium", browserTest === "connected" ? "text-emerald-600" : browserTest === "failed" ? "text-destructive" : "text-muted-foreground")}>
              {browserTest === "connected" ? "Connected · live extension response received" : browserTest === "testing" ? "Testing the browser connection…" : browserTest === "failed" ? "Connection not verified" : "Not tested"}
            </p>
          </div>
          <button onClick={() => void testBrowserConnection()} disabled={browserTest === "testing" || !isTauri()} className="shrink-0 rounded-full border border-border px-3 py-1.5 text-xs font-medium hover:bg-secondary disabled:opacity-50">
            {browserTest === "testing" ? "Testing…" : "Test browser connection"}
          </button>
        </div>
        {browserTest === "connected" && <div className="mt-4 border-t border-border pt-3">
          <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground">
            <span>Live tabs received: <strong className="text-foreground">{browserTabs.length}</strong></span>
            <span>Verified at: <strong className="text-foreground">{browserCheckedAt}</strong></span>
          </div>
          <p className="mt-1 break-all text-[10px] text-muted-foreground">Browser client: {browserClient}</p>
          {browserTabs.length > 0 ? <div className="mt-3 max-h-52 space-y-1 overflow-y-auto">
            {browserTabs.map((tab) => <div key={tab.id} className="flex min-w-0 items-start gap-2 rounded-lg bg-secondary/50 px-3 py-2">
              <span className={cn("mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full", tab.active ? "bg-emerald-500" : "bg-muted-foreground/40")} />
              <div className="min-w-0"><p className="truncate text-xs font-medium">{tab.title || "Untitled tab"}{tab.active ? " · Active" : ""}</p><p className="truncate text-[10px] text-muted-foreground">{tab.url}</p></div>
            </div>)}
          </div> : <p className="mt-3 text-xs text-muted-foreground">The extension responded successfully. No readable HTTP/HTTPS tabs are currently open.</p>}
        </div>}
        {browserTest === "failed" && <p className="mt-3 rounded-lg bg-destructive/5 px-3 py-2 text-xs leading-5 text-destructive">{browserError}</p>}
        {!isTauri() && <p className="mt-2 text-xs text-muted-foreground">Available in the installed desktop application.</p>}
      </section>
      <Row title="Sample conversations"><button className="rounded-full border border-border px-3 py-1.5 text-xs" onClick={seed}>Add samples</button></Row>
      <Row title="Streaming response" sub="Any prompt in demo mode."><button className="rounded-full border border-border px-3 py-1.5 text-xs" onClick={() => demo("Hello")}>Try</button></Row>
      <Row title="Code block response"><button className="rounded-full border border-border px-3 py-1.5 text-xs" onClick={() => demo("write code")}>Try</button></Row>
      <Row title="Error state" sub="Prompts containing “error” fail on purpose."><button className="rounded-full border border-border px-3 py-1.5 text-xs" onClick={() => demo("show an error")}>Try</button></Row>
      <Row title="Theme"><button className="rounded-full border border-border px-3 py-1.5 text-xs" onClick={() => updateSettings({ theme: document.documentElement.classList.contains("dark") ? "light" : "dark" })}>Toggle light / dark</button></Row>
    </div>
  );
}

function UpdateCheck() {
  const [current, setCurrent] = useState("0.2.4");
  const [latest, setLatest] = useState<{ tag_name: string; html_url: string; name?: string; assets?: { name: string; browser_download_url: string; digest?: string | null }[] } | null>(null);
  const [status, setStatus] = useState("Checking for updates…");
  const [installing, setInstalling] = useState(false);
  const [hasUpdate, setHasUpdate] = useState(false);

  const check = useCallback(async () => {
    setStatus("Checking for updates…");
    try {
      const currentVersion = isTauri() ? await getVersion() : "0.2.4";
      setCurrent(currentVersion);
      const response = await fetch("https://api.github.com/repos/amanididier/scouterbird/releases/latest", {
        headers: { Accept: "application/vnd.github+json" },
      });
      if (response.status === 404) {
        setLatest(null);
        setHasUpdate(false);
        setStatus("No published release is available yet.");
        return;
      }
      if (!response.ok) throw new Error("GitHub release check failed.");
      const release = await response.json() as { tag_name: string; html_url: string; name?: string; assets?: { name: string; browser_download_url: string; digest?: string | null }[] };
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
      setHasUpdate(comparison > 0);
      setStatus(comparison > 0 ? "A newer ScouterBird release is available." : "You're using the latest published version.");
    } catch {
      setStatus("Couldn't check right now. Check your internet connection and try again.");
    }
  }, []);
  async function downloadAndInstall() {
    const installer = latest?.assets?.find((asset) => asset.name.toLowerCase().endsWith(".exe"));
    const digest = installer?.digest?.replace(/^sha256:/i, "");
    if (!installer || !digest || !/^[a-f0-9]{64}$/i.test(digest)) {
      setStatus("This release has no verified Windows installer yet. Use the release page to download it manually.");
      return;
    }
    setInstalling(true);
    setStatus("Downloading and verifying the update…");
    try {
      await invoke("download_and_install_update", { url: installer.browser_download_url, sha256: digest });
      setStatus("Update verified. ScouterBird is closing and the installer will open.");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "The update could not be installed. You can download it manually.");
      setInstalling(false);
    }
  }

  useEffect(() => {
    const refresh = () => { void check(); };
    refresh();
    window.addEventListener("focus", refresh);
    const interval = window.setInterval(refresh, 6 * 60 * 60 * 1000);
    return () => {
      window.removeEventListener("focus", refresh);
      window.clearInterval(interval);
    };
  }, [check]);

  const installer = latest?.assets?.find((asset) => asset.name.toLowerCase().endsWith(".exe"));
  const verifiedInstaller = !!installer?.digest?.replace(/^sha256:/i, "").match(/^[a-f0-9]{64}$/i);

  return (
    <div className="mt-7 w-full border-t border-border pt-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="text-sm font-medium">Software updates</div>
          <p className="mt-1 text-xs text-muted-foreground">Installed version: {current}</p>
          <p className="mt-1 text-xs text-muted-foreground">{status}</p>
        </div>
        <button disabled={installing} onClick={() => void check()} className="rounded-full border border-border px-3 py-1.5 text-xs hover:bg-secondary disabled:opacity-50">Check now</button>
      </div>
      {latest && hasUpdate && <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg bg-secondary/60 px-3 py-2">
        <span className="text-xs font-medium">{latest.name || latest.tag_name}</span>
        <span className="flex items-center gap-3">
          {isTauri() && verifiedInstaller
            ? <button disabled={installing} onClick={() => void downloadAndInstall()} className="text-xs font-medium text-link underline underline-offset-2 disabled:opacity-50">{installing ? "Downloading…" : "Download and install"}</button>
            : <a href={installer?.browser_download_url || latest.html_url} target="_blank" rel="noreferrer" className="text-xs font-medium text-link underline underline-offset-2">Download installer</a>}
          <a href={latest.html_url} target="_blank" rel="noreferrer" className="text-xs text-muted-foreground underline underline-offset-2">Release notes</a>
        </span>
      </div>}
    </div>
  );
}

function VersionLabel() {
  const [version, setVersion] = useState("…");
  useEffect(() => { if (isTauri()) void getVersion().then(setVersion).catch(() => setVersion("Unavailable")); else setVersion("Web preview"); }, []);
  return <>{version}</>;
}

function AboutTab() {
  return (
    <div className="flex flex-col items-start">
      <LogoMark className="h-14 w-14 text-foreground" />
      <h2 className="mt-4 text-lg font-semibold">ScouterBird</h2>
      <p className="text-xs text-muted-foreground">Version <VersionLabel /> · Windows desktop</p>
      <p className="mt-4 max-w-md text-sm text-muted-foreground">A universal AI companion that comes to you, across every app on your desktop. Conversations and settings stay on this device.</p>
      <UpdateCheck />
    </div>
  );
}
