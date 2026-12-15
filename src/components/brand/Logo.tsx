import { cn } from "@/lib/utils";

/** ScouterBird mark: a single African grey parrot in profile. Uses currentColor so it works in black or white. */
export function LogoMark({ className, title = "ScouterBird" }: { className?: string; title?: string }) {
  return <img src="/favicon.svg" alt={title} className={cn("h-6 w-6 object-contain", className)} />;}

export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2 font-semibold tracking-tight", className)}>
      <LogoMark className="h-6 w-6" />
      ScouterBird
    </span>
  );
}
