import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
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
  const count = useStore((x) => x.conversations.length);
  const recent = useStore((x) => x.conversations.slice(0, 4));
  return (
    <div className="mx-auto max-w-3xl px-6 py-12">
      <h1 className="text-2xl font-semibold tracking-tight">Overview</h1>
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
