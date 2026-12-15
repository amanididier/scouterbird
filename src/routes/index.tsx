import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { isTauri } from "@tauri-apps/api/core";
import { ArrowRight, Check, Keyboard, Plug, ShieldCheck, Sparkles } from "lucide-react";
import { LogoMark } from "@/components/brand/Logo";
import { openComposer, updateSettings, useStore } from "@/lib/store";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "ScouterBird — Overview" },
      { name: "description", content: "Summon ScouterBird's AI composer over any app with one shortcut." },
      { property: "og:title", content: "ScouterBird" },
      { property: "og:description", content: "Summon ScouterBird's AI composer over any app with one shortcut." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Index,
});

function Index() {
  const onboarded = useStore((s) => s.settings.onboarded);
  return onboarded ? <Overview /> : <Onboarding />;
}

const STEPS = [
  { icon: Sparkles, title: "AI that comes to you", body: "ScouterBird is a small composer that floats above whatever you're working in — email, documents, code or the web. Ask, read the answer, and keep working." },
  { icon: Keyboard, title: "Summon it anywhere", body: "Press Ctrl + Space (⌘ + Space on macOS if it's free) to open the composer. Escape hides it. You can change both in Settings → Shortcuts." },
  { icon: Plug, title: "Connect an AI provider", body: "Lovable AI works out of the box. Demo mode gives clearly labelled sample answers so you can try everything first." },
  { icon: ShieldCheck, title: "You control the context", body: "Nothing on your screen, clipboard or files is shared unless you add it. App awareness and screen capture are off until you turn them on." },
];

function Onboarding() {
  const [i, setI] = useState(0);
  const step = STEPS[i] ?? STEPS[0]!;
  const Icon = step.icon;
  const last = i === STEPS.length - 1;
  return (
    <div className="mx-auto flex min-h-[80vh] max-w-md flex-col justify-center px-6">
      <LogoMark className="h-12 w-12 text-foreground" />
      <p className="mt-6 text-xs text-muted-foreground">Step {i + 1} of {STEPS.length}</p>
      <div className="mt-2 flex items-center gap-2"><Icon className="h-4 w-4 text-link" /><h1 className="text-xl font-semibold tracking-tight">{step.title}</h1></div>
      <p className="mt-3 text-[15px] leading-relaxed text-muted-foreground">{step.body}</p>
      {i === 2 && <ProviderPicker />}
      <div className="mt-8 flex items-center gap-2">
        {last ? (
          <button className="rounded-full bg-primary px-4 py-2 text-sm font-medium text-primary-foreground" onClick={() => { updateSettings({ onboarded: true }); openComposer(true); }}>
            Try Composer
          </button>
        ) : (
          <button className="inline-flex items-center gap-1.5 rounded-full bg-primary px-4 py-2 text-sm font-medium text-primary-foreground" onClick={() => setI(i + 1)}>
            Continue <ArrowRight className="h-4 w-4" />
          </button>
        )}
        <button className="rounded-full px-4 py-2 text-sm text-muted-foreground hover:text-foreground" onClick={() => updateSettings({ onboarded: true })}>Skip setup</button>
      </div>
      <div className="mt-10 flex gap-1.5">{STEPS.map((_, j) => <span key={j} className={`h-1 flex-1 rounded-full ${j <= i ? "bg-foreground" : "bg-border"}`} />)}</div>
    </div>
  );
}

function ProviderPicker() {
  const provider = useStore((s) => s.settings.provider);
  return (
    <div className="mt-5 grid gap-2">
      {([["lovable", "Lovable AI", "Real answers, no key needed"], ["demo", "Demo mode", "Simulated answers for testing"]] as const).map(([id, name, sub]) => (
        <button key={id} onClick={() => updateSettings({ provider: id })} className={`flex items-center justify-between rounded-xl border px-4 py-3 text-left ${provider === id ? "border-ring bg-accent" : "border-border"}`}>
          <span><span className="block text-sm font-medium">{name}</span><span className="text-xs text-muted-foreground">{sub}</span></span>
          {provider === id && <Check className="h-4 w-4 text-link" />}
        </button>
      ))}
    </div>
  );
}

function Overview() {
  const s = useStore((x) => x.settings);
  const [update, setUpdate] = useState<{ version: string; url: string } | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateChecked, setUpdateChecked] = useState(false);

  useEffect(() => {
    let active = true;
    const checkForUpdates = async () => {
      setCheckingUpdate(true);
      try {
        const installed = isTauri() ? await getVersion() : "0.1.0";
        const response = await fetch("https://api.github.com/repos/amanididier/scouterbird/releases/latest", {
          headers: { Accept: "application/vnd.github+json" },
        });
        if (!response.ok) return;
        if (active) setUpdateChecked(true);
        const release = await response.json() as { tag_name?: string; html_url?: string; draft?: boolean; prerelease?: boolean };
        const latest = (release.tag_name ?? "").replace(/^v/, "");
        const currentParts = installed.split(".").map(Number);
        const latestParts = latest.split(".").map(Number);
        const newer = latestParts.some((part, index) => part > (currentParts[index] ?? 0) &&
          latestParts.slice(0, index).every((value, i) => value === (currentParts[i] ?? 0)));
        if (active && newer && release.html_url && !release.draft && !release.prerelease) {
          setUpdate({ version: release.tag_name ?? latest, url: release.html_url });
        } else if (active) setUpdate(null);
      } catch {
        // Update checks are best-effort; they must never block the dashboard.
      } finally {
        if (active) setCheckingUpdate(false);
      }
    };
    void checkForUpdates();
    return () => { active = false; };
  }, []);
  const count = useStore((x) => x.conversations.length);
  const recent = useStore((x) => x.conversations.slice(0, 4));
  return (
    <div className="mx-auto max-w-3xl px-6 py-12">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">Overview</h1>
        {update ? (
          <a href={update.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 rounded-full border border-link/30 bg-accent px-3 py-1.5 text-xs font-medium text-link hover:bg-accent/80">
            <span className="h-1.5 w-1.5 rounded-full bg-link" /> Update available · {update.version} <ArrowRight className="h-3 w-3" />
          </a>
        ) : (
          <span className="text-xs text-muted-foreground">{checkingUpdate ? "Checking for updates…" : updateChecked ? "You're up to date" : "Update check unavailable"}</span>
        )}
      </div>
      <p className="mt-1 text-sm text-muted-foreground">ScouterBird is ready. Press <kbd className="rounded border border-border px-1.5 py-0.5 text-xs">{s.shortcuts.open}</kbd> anywhere to summon it.</p>
      <button onClick={() => openComposer(true)} className="mt-6 rounded-full bg-primary px-4 py-2 text-sm font-medium text-primary-foreground">Open composer</button>
      <dl className="mt-10 grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-border bg-border sm:grid-cols-4">
        {[["Provider", s.provider === "demo" ? "Demo mode" : s.provider === "gemini" ? "Gemini BYOK" : "Lovable AI"], ["Model", s.provider === "demo" ? "Simulated" : s.provider === "gemini" ? s.model : "GPT-6 Astra"], ["Shortcut", s.shortcutsPaused ? "Paused" : s.shortcuts.open], ["Conversations", String(count)]].map(([k, v]) => (
          <div key={k} className="bg-background p-4"><dt className="text-xs text-muted-foreground">{k}</dt><dd className="mt-1 truncate text-sm font-medium">{v}</dd></div>
        ))}
      </dl>
      <div className="mt-10 flex items-center justify-between"><h2 className="text-sm font-medium">Recent</h2><Link to="/history" className="text-xs text-link">View all</Link></div>
      {recent.length === 0 ? <p className="mt-3 text-sm text-muted-foreground">No conversations yet.</p> : (
        <ul className="mt-3 divide-y divide-border rounded-xl border border-border">
          {recent.map((c) => <li key={c.id} className="truncate px-4 py-3 text-sm">{c.title}</li>)}
        </ul>
      )}
    </div>
  );
}
