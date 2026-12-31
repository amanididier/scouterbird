import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Outlet, Link, createRootRouteWithContext, useRouter, useRouterState, HeadContent, Scripts, type ErrorComponentProps } from "@tanstack/react-router";
import { useEffect, type ReactNode } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { FileText, History as HistoryIcon, Search, Settings as SettingsIcon, UserRound } from "lucide-react";
import { Toaster } from "@/components/ui/sonner";
import { Composer } from "@/components/composer/Composer";
import { Wordmark } from "@/components/brand/Logo";
import { getState, useStore } from "@/lib/store";
import appCss from "../styles.css?url";
import { reportLovableError } from "../lib/lovable-error-reporting";

function NotFoundComponent() {
  return <div className="flex min-h-[70vh] items-center justify-center px-6"><div className="max-w-sm text-center"><h1 className="text-3xl font-semibold">This page is not here</h1><p className="mt-2 text-sm text-muted-foreground">Your notes and saved work remain on this device.</p><Link to="/" className="mt-5 inline-flex rounded-full bg-primary px-4 py-2 text-sm text-primary-foreground">Back to Notes</Link></div></div>;
}

function ErrorComponent({ error, reset }: ErrorComponentProps) {
  console.error(error);
  const router = useRouter();
  useEffect(() => { reportLovableError(error, { boundary: "root_error_boundary" }); }, [error]);
  return <div className="flex min-h-[70vh] items-center justify-center px-6"><div className="max-w-sm text-center"><div className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-secondary"><FileText className="h-5 w-5" /></div><h1 className="mt-4 text-lg font-semibold">ScouterBird is recovering</h1><p className="mt-2 text-sm text-muted-foreground">Your locally saved notes are kept safe. You can return to your workspace or retry this view.</p><div className="mt-5 flex justify-center gap-2"><Link to="/" className="rounded-full bg-primary px-4 py-2 text-sm text-primary-foreground">Open Notes</Link><button onClick={() => { router.invalidate(); reset(); }} className="rounded-full border border-border px-4 py-2 text-sm">Retry</button></div></div></div>;
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" }, { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "ScouterBird" }, { name: "description", content: "A calm home for your notes, research and ideas." },
      { name: "author", content: "ScouterBird" }, { property: "og:title", content: "ScouterBird" },
      { property: "og:description", content: "A calm home for your notes, research and ideas." }, { property: "og:type", content: "website" },
    ],
    links: [
      { rel: "stylesheet", href: appCss }, { rel: "icon", href: "/favicon.svg", type: "image/svg+xml" },
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "stylesheet", href: "https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&display=swap" },
    ],
  }),
  shellComponent: RootShell, component: RootComponent,
  notFoundComponent: NotFoundComponent, errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  return <html lang="en"><head><HeadContent /></head><body>{children}<Scripts /></body></html>;
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  const searchStr = useRouterState({ select: (state) => state.location.searchStr });
  const overlay = new URLSearchParams(searchStr).get("overlay") === "1";
  if (overlay) return <QueryClientProvider client={queryClient}>
    <ThemeSync overlay />
    <div data-composer-overlay="true" className="min-h-screen bg-transparent px-3 py-3"><Composer forceOpen /></div>
    <Toaster position="top-center" />
  </QueryClientProvider>;
  return <QueryClientProvider client={queryClient}>
    <ThemeSync />
    <div className="min-h-screen bg-background text-foreground">
      <header className="sticky top-0 z-30 border-b border-border/80 bg-background/90 backdrop-blur-xl">
        <div className="mx-auto flex h-[62px] max-w-6xl items-center justify-between px-5 md:px-10">
          <Link to="/" aria-label="ScouterBird home" className="shrink-0"><Wordmark /></Link>
          <nav className="absolute left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-full bg-secondary/70 p-1">
            <Link to="/" activeOptions={{ exact: true }} className="inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground data-[status=active]:bg-background data-[status=active]:text-foreground data-[status=active]:shadow-sm"><FileText className="h-3.5 w-3.5" />Notes</Link>
            <Link to="/history" className="inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground data-[status=active]:bg-background data-[status=active]:text-foreground data-[status=active]:shadow-sm"><HistoryIcon className="h-3.5 w-3.5" />History</Link>
            <a href="/#notes-search" className="inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground"><Search className="h-3.5 w-3.5" />Search</a>
          </nav>
          <div className="flex items-center gap-2">
            <Link to="/settings" aria-label="Settings" title="Settings" className="icon-btn h-9 w-9"><SettingsIcon className="h-[17px] w-[17px]" /></Link>
            <div aria-label="Local workspace" title="Local workspace" className="flex h-9 w-9 items-center justify-center rounded-full border border-border bg-secondary text-muted-foreground"><UserRound className="h-4 w-4" /></div>
          </div>
        </div>
      </header>
      <main className="min-h-[calc(100vh-62px)]"><Outlet /></main>
    </div>
    <Composer />
    <Toaster position="top-center" />
  </QueryClientProvider>;
}

function ThemeSync({ overlay = false }: { overlay?: boolean }) {
  const theme = useStore((s) => s.settings.theme);
  useEffect(() => {
    if (overlay) { document.documentElement.classList.add("dark"); return; }
    if (isTauri()) {
      const settings = getState().settings;
      void invoke("configure_global_shortcut", {
        shortcut: settings.shortcuts.open,
        paused: settings.shortcutsPaused,
      }).catch((error) => console.error("Could not restore ScouterBird's global shortcut:", error));
    }
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => document.documentElement.classList.toggle("dark", theme === "dark" || (theme === "system" && mq.matches));
    apply(); mq.addEventListener("change", apply); return () => mq.removeEventListener("change", apply);
  }, [theme, overlay]);
  return null;
}
