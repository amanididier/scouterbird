import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { MessageSquare, Pencil, Search, Trash2 } from "lucide-react";
import { continueConversation, deleteConversation, renameConversation, useStore } from "@/lib/store";

export const Route = createFileRoute("/history")({
  head: () => ({
    meta: [
      { title: "History — ScouterBird" },
      { name: "description", content: "Search, rename and continue your ScouterBird conversations." },
      { property: "og:title", content: "History — ScouterBird" },
      { property: "og:description", content: "Search, rename and continue your ScouterBird conversations." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: History,
});

function History() {
  const all = useStore((s) => s.conversations);
  const [q, setQ] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const list = all.filter((c) => (c.title + c.messages.map((m) => m.content).join(" ")).toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="mx-auto max-w-3xl px-6 py-12">
      <h1 className="text-2xl font-semibold tracking-tight">History</h1>
      <p className="mt-1 text-sm text-muted-foreground">Stored only on this device.</p>
      <label className="mt-6 flex items-center gap-2 rounded-xl border border-border px-3 py-2 focus-within:border-ring">
        <Search className="h-4 w-4 text-muted-foreground" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search conversations" aria-label="Search conversations" className="flex-1 bg-transparent text-sm outline-hidden" />
      </label>
      {list.length === 0 ? <p className="mt-8 text-sm text-muted-foreground">{all.length ? "No matches." : "Conversations you have with the composer appear here."}</p> : (
        <ul className="mt-4 divide-y divide-border rounded-xl border border-border">
          {list.map((c) => (
            <li key={c.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 px-4 py-3">
              {editing === c.id ? (
                <input autoFocus defaultValue={c.title} aria-label="Conversation title" className="rounded-md border border-ring bg-transparent px-2 py-1 text-sm outline-hidden"
                  onKeyDown={(e) => { if (e.key === "Enter") { renameConversation(c.id, e.currentTarget.value.trim() || c.title); setEditing(null); } if (e.key === "Escape") setEditing(null); }}
                  onBlur={(e) => { renameConversation(c.id, e.currentTarget.value.trim() || c.title); setEditing(null); }} />
              ) : (
                <button className="min-w-0 text-left" onClick={() => continueConversation(c.id)}>
                  <span className="block truncate text-sm font-medium">{c.title}</span>
                  <span className="text-xs text-muted-foreground">{c.messages.length} messages · {new Date(c.updatedAt).toLocaleString()}</span>
                </button>
              )}
              <span className="flex shrink-0 gap-1">
                <button aria-label="Continue" className="icon-btn" onClick={() => continueConversation(c.id)}><MessageSquare className="h-3.5 w-3.5" /></button>
                <button aria-label="Rename" className="icon-btn" onClick={() => setEditing(c.id)}><Pencil className="h-3.5 w-3.5" /></button>
                <button aria-label="Delete" className="icon-btn hover:text-destructive" onClick={() => deleteConversation(c.id)}><Trash2 className="h-3.5 w-3.5" /></button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
