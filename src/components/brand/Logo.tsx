import { cn } from "@/lib/utils";

/** ScouterBird mark: a single African grey parrot in profile. Uses currentColor so it works in black or white. */
export function LogoMark({ className, title = "ScouterBird" }: { className?: string; title?: string }) {
  return (
    <svg viewBox="0 0 64 64" role="img" aria-label={title} className={cn("h-6 w-6", className)}>
      <path
        fill="currentColor"
        fillRule="evenodd"
        d="M18 60C12 48 11 33 17 23C22 14 32 9 42 11C50 12.5 56 18 57.5 25C58.5 30 56.5 35 52.5 36.5C50.5 37.2 48.6 36.4 47.6 34.6C46 37 45 40 45 44C45 51 40 57 33 62Z M39.5 21.5a2.6 2.6 0 1 0 0.01 0Z"
      />
      <path d="M47.6 34.6C49 31 49.5 27.5 48.5 24" fill="none" stroke="var(--background)" strokeWidth="1.6" strokeLinecap="round" />
      <path d="M22 40C25 46 29 50 34 52" fill="none" stroke="var(--background)" strokeWidth="1.6" strokeLinecap="round" opacity="0.6" />
    </svg>
  );
}

export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2 font-semibold tracking-tight", className)}>
      <LogoMark className="h-6 w-6" />
      ScouterBird
    </span>
  );
}
