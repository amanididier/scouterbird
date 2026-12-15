import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  HeadContent,
  Scripts,
  type ErrorComponentProps,
} from "@tanstack/react-router";
import { useEffect, type ReactNode } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { Clock, LayoutGrid, Settings as SettingsIcon } from "lucide-react";
import { Toaster } from "@/components/ui/sonner";
import { Composer } from "@/components/composer/Composer";
import { Wordmark } from "@/components/brand/Logo";
import { useStore, openComposer } from "@/lib/store";

import appCss from "../styles.css?url";
import { reportLovableError } from "../lib/lovable-error-reporting";

function NotFoundComponent() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-7xl font-bold text-foreground">404</h1>
        <h2 className="mt-4 text-xl font-semibold text-foreground">Page not found</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          The page you're looking for doesn't exist or has been moved.
        </p>
        <div className="mt-6">
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Go home
          </Link>
        </div>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: ErrorComponentProps) {
  console.error(error);
  const router = useRouter();
  useEffect(() => {
    reportLovableError(error, { boundary: "tanstack_root_error_component" });
  }, [error]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-xl font-semibold tracking-tight text-foreground">
          This page didn't load
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Something went wrong on our end. You can try refreshing or head back home.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            onClick={() => {
              router.invalidate();
              reset();
            }}
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Try again
          </button>
          <a
            href="/"
            className="inline-flex items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent"
          >
            Go home
          </a>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    // Replace these placeholders with the app's name and description when first building the app.
    // Each content route, / included, must still set its own head(). Never add og:image or
    // twitter:image here: every page without its own would inherit the root's preview image.
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "ScouterBird" },
      { name: "description", content: "ScouterBird — a universal AI composer you summon over any app." },
      { name: "author", content: "ScouterBird" },
      { property: "og:title", content: "ScouterBird" },
      { property: "og:description", content: "ScouterBird — a universal AI composer you summon over any app." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [
      {
        rel: "stylesheet",
        href: appCss,
      },
      { rel: "icon", href: "/favicon.svg", type: "image/svg+xml" },
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "stylesheet", href: "https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&display=swap" },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  // Both native windows load the same packaged index.html. The query flag selects the overlay.
  const overlay = typeof window !== "undefined" && new URLSearchParams(window.location.search).get("window") === "overlay";
  if (overlay) return <QueryClientProvider client={queryClient}><ThemeSync /><Composer /><Toaster position="top-center" /></QueryClientProvider>;

  return (
    <QueryClientProvider client={queryClient}>
      {/* Required: nested routes render here. Removing <Outlet /> breaks all child routes. */}
      <ThemeSync />
      <div className="flex min-h-screen">
        <aside className="sticky top-0 hidden h-screen w-56 shrink-0 flex-col border-r border-sidebar-border bg-sidebar px-3 py-5 md:flex">
          <Link to="/" className="px-2 text-[15px]"><Wordmark /></Link>
          <nav className="mt-8 flex flex-col gap-0.5 text-sm">
            <NavItem to="/" icon={<LayoutGrid className="h-4 w-4" />} label="Overview" />
            <NavItem to="/history" icon={<Clock className="h-4 w-4" />} label="History" />
            <NavItem to="/settings" icon={<SettingsIcon className="h-4 w-4" />} label="Settings" />
          </nav>
          <button onClick={() => openComposer(true)} className="mt-auto rounded-lg border border-border bg-background px-3 py-2 text-left text-xs text-muted-foreground hover:text-foreground">
            Open composer <kbd className="float-right font-sans">Ctrl Space</kbd>
          </button>
        </aside>
        <main className="min-w-0 flex-1 pb-48">
          <header className="flex items-center justify-between border-b border-border px-4 py-3 md:hidden">
            <Wordmark />
            <nav className="flex gap-3 text-sm"><Link to="/">Overview</Link><Link to="/history">History</Link><Link to="/settings">Settings</Link></nav>
          </header>
          <Outlet />
        </main>
      </div>
      {typeof window !== "undefined" && !isTauri() && <Composer />}
      <Toaster position="top-center" />
    </QueryClientProvider>
  );
}

function NavItem({ to, icon, label }: { to: "/" | "/history" | "/settings"; icon: ReactNode; label: string }) {
  return (
    <Link
      to={to}
      activeOptions={{ exact: to === "/" }}
      className="flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-muted-foreground hover:bg-sidebar-accent hover:text-foreground data-[status=active]:bg-sidebar-accent data-[status=active]:font-medium data-[status=active]:text-foreground"
    >
      {icon}
      {label}
    </Link>
  );
}

function ThemeSync() {
  const theme = useStore((s) => s.settings.theme);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => document.documentElement.classList.toggle("dark", theme === "dark" || (theme === "system" && mq.matches));
    apply();
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, [theme]);
  return null;
}
