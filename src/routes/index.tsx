import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { FileText, ImagePlus, MoreHorizontal, Pin, Plus, Search, Trash2, X } from "lucide-react";
import { createNote, deleteNote, saveNote, selectNote, toggleNotePin, uid, useStore, type Note, type NoteAttachment } from "@/lib/store";
import { toast } from "sonner";

export const Route = createFileRoute("/")({
  head: () => ({ meta: [
    { title: "Notes — ScouterBird" },
    { name: "description", content: "A quiet workspace for notes, research and ideas." },
  ] }),
  component: NotesWorkspace,
});

function NotesWorkspace() {
  const notes = useStore((s) => s.notes);
  const activeId = useStore((s) => s.activeNoteId);
  const [query, setQuery] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const [attachmentKind, setAttachmentKind] = useState<"image" | "document">("document");

  useEffect(() => {
    if (notes.length === 0) createNote();
  }, [notes.length]);

  const active = notes.find((n) => n.id === activeId) ?? notes[0] ?? null;
  const filtered = useMemo(() => notes
    .filter((n) => (n.title + " " + n.content + " " + n.project).toLowerCase().includes(query.toLowerCase()))
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt), [notes, query]);

  function patch(patch: Partial<Note>) {
    if (!active) return;
    saveNote({ ...active, ...patch, updatedAt: Date.now() });
  }
  function addAttachment(kind: "image" | "document") {
    setAttachmentKind(kind);
    if (fileRef.current) {
      fileRef.current.accept = kind === "image" ? "image/*" : ".txt,.md,.pdf,.doc,.docx,.csv";
      fileRef.current.click();
    }
  }
  async function onFile(file?: File) {
    if (!file || !active) return;
    const isImage = file.type.startsWith("image/");
    if (isImage && file.size > 1_500_000) { toast.error("Keep images under 1.5 MB so your notes stay local and responsive."); return; }
    if (!isImage && file.size > 200_000) { toast.error("For now, text documents must be under 200 KB."); return; }
    const attachment: NoteAttachment = { id: uid(), name: file.name, type: isImage ? "image" : "document" };
    if (isImage) {
      attachment.dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = reject; reader.readAsDataURL(file);
      });
    } else if (file.type.startsWith("text/") || /\.(txt|md|csv)$/i.test(file.name)) {
      attachment.text = await file.text();
    } else {
      attachment.text = "Preview is not available for this file type yet. The file name is saved with this note.";
    }
    patch({ attachments: [...active.attachments, attachment] });
  }
  function removeAttachment(id: string) {
    if (active) patch({ attachments: active.attachments.filter((a) => a.id !== id) });
  }

  return (
    <div className="mx-auto flex min-h-[calc(100vh-68px)] max-w-6xl flex-col px-5 pb-36 pt-8 md:px-10">
      <div className="mb-7 flex items-center justify-between gap-4">
        <div><p className="text-xs font-medium uppercase tracking-[0.16em] text-muted-foreground">Your workspace</p><h1 className="mt-1 text-3xl font-semibold tracking-tight">Notes</h1></div>
        <button onClick={() => createNote()} className="inline-flex items-center gap-2 rounded-full bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-85"><Plus className="h-4 w-4" />New note</button>
      </div>
      <div className="grid min-h-[560px] flex-1 overflow-hidden rounded-2xl border border-border bg-card md:grid-cols-[270px_minmax(0,1fr)]">
        <aside className="flex min-h-0 flex-col border-b border-border bg-secondary/35 md:border-b-0 md:border-r">
          <label id="notes-search" className="m-3 flex items-center gap-2 rounded-xl border border-border bg-background px-3 py-2.5 focus-within:border-ring">
            <Search className="h-4 w-4 shrink-0 text-muted-foreground" />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search your notes" aria-label="Search notes" className="min-w-0 flex-1 bg-transparent text-sm outline-hidden" />
            {query && <button aria-label="Clear search" onClick={() => setQuery("")}><X className="h-3.5 w-3.5 text-muted-foreground" /></button>}
          </label>
          <div className="flex items-center justify-between px-4 pb-2 text-[11px] font-medium uppercase tracking-wider text-muted-foreground"><span>All notes</span><span>{filtered.length}</span></div>
          <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
            {filtered.length === 0 ? <p className="px-3 py-8 text-center text-xs text-muted-foreground">No notes match your search.</p> : filtered.map((note) => (
              <button key={note.id} onClick={() => selectNote(note.id)} className={"mb-1 block w-full rounded-xl px-3 py-3 text-left transition-colors " + (active?.id === note.id ? "bg-background shadow-sm ring-1 ring-border" : "hover:bg-background/70")}>
                <span className="flex items-center gap-1.5 text-sm font-medium"><span className="min-w-0 flex-1 truncate">{note.title || "Untitled"}</span>{note.pinned && <Pin className="h-3 w-3 shrink-0 text-link" />}</span>
                <span className="mt-1 block truncate text-xs text-muted-foreground">{note.content.trim().slice(0, 72) || "No additional text"}</span>
                <span className="mt-2 block text-[10px] text-muted-foreground">{new Date(note.updatedAt).toLocaleDateString()}</span>
              </button>
            ))}
          </div>
        </aside>

        <section className="relative flex min-h-[560px] min-w-0 flex-col bg-background">
          {active ? <>
            <div className="flex items-center justify-between border-b border-border px-5 py-3">
              <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground"><span>Notes</span><span>/</span><span className="truncate">{active.project || "Personal"}</span></div>
              <div className="relative flex items-center gap-1">
                <button aria-label={active.pinned ? "Unpin note" : "Pin note"} className="icon-btn" onClick={() => toggleNotePin(active.id)}><Pin className={"h-4 w-4 " + (active.pinned ? "fill-current text-link" : "")} /></button>
                <button aria-label="More note actions" className="icon-btn" onClick={() => setMenuOpen((v) => !v)}><MoreHorizontal className="h-4 w-4" /></button>
                {menuOpen && <div className="absolute right-0 top-9 z-10 w-40 rounded-xl border border-border bg-card p-1 shadow-lg"><button onClick={() => { deleteNote(active.id); setMenuOpen(false); }} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs text-destructive hover:bg-secondary"><Trash2 className="h-3.5 w-3.5" />Delete note</button></div>}
              </div>
            </div>
            <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col px-6 py-8 md:px-12 md:py-12">
              <input value={active.title} onChange={(e) => patch({ title: e.target.value })} placeholder="Untitled" aria-label="Note title" className="w-full bg-transparent text-3xl font-semibold tracking-tight outline-hidden placeholder:text-muted-foreground/50 md:text-4xl" />
              <input value={active.project} onChange={(e) => patch({ project: e.target.value })} placeholder="Add a project or category…" aria-label="Project or category" className="mt-4 w-full max-w-xs bg-transparent text-xs text-muted-foreground outline-hidden placeholder:text-muted-foreground/60" />
              <div className="my-7 h-px bg-border" />
              <textarea value={active.content} onChange={(e) => patch({ content: e.target.value })} placeholder="Start writing… Capture an idea, collect research, or work through a question." aria-label="Note content" className="min-h-[300px] w-full flex-1 resize-none bg-transparent text-[15px] leading-7 text-foreground outline-hidden placeholder:text-muted-foreground/60" />
              {active.attachments.length > 0 && <div className="mt-6 grid gap-3 sm:grid-cols-2">
                {active.attachments.map((a) => <div key={a.id} className="group relative overflow-hidden rounded-xl border border-border bg-card">
                  {a.type === "image" && a.dataUrl ? <img src={a.dataUrl} alt={a.name} className="max-h-64 w-full object-contain bg-secondary/30" /> : <div className="flex items-center gap-3 p-4"><FileText className="h-8 w-8 text-muted-foreground" /><div className="min-w-0"><p className="truncate text-sm font-medium">{a.name}</p><p className="text-xs text-muted-foreground">Document attachment</p></div></div>}
                  {a.text && <details className="border-t border-border px-3 py-2"><summary className="cursor-pointer text-xs text-muted-foreground">Preview text</summary><pre className="mt-2 max-h-36 overflow-auto whitespace-pre-wrap text-xs">{a.text}</pre></details>}
                  <button aria-label={"Remove " + a.name} onClick={() => removeAttachment(a.id)} className="absolute right-2 top-2 rounded-full bg-background/90 p-1.5 opacity-0 shadow-sm transition-opacity group-hover:opacity-100"><X className="h-3.5 w-3.5" /></button>
                </div>)}
              </div>}
              <div className="mt-8 flex flex-wrap items-center gap-2 border-t border-border pt-4">
                <span className="mr-auto text-[11px] text-muted-foreground">Saved on this device · {new Date(active.updatedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
                <input ref={fileRef} type="file" hidden onChange={(e) => { void onFile(e.target.files?.[0]); e.currentTarget.value = ""; }} />
                <button onClick={() => addAttachment("image")} className="inline-flex items-center gap-1.5 rounded-full border border-border px-3 py-1.5 text-xs text-muted-foreground hover:bg-secondary hover:text-foreground"><ImagePlus className="h-3.5 w-3.5" />@image</button>
                <button onClick={() => addAttachment("document")} className="inline-flex items-center gap-1.5 rounded-full border border-border px-3 py-1.5 text-xs text-muted-foreground hover:bg-secondary hover:text-foreground"><FileText className="h-3.5 w-3.5" />@doc</button>
              </div>
            </div>
          </> : <div className="m-auto max-w-sm px-6 text-center"><FileText className="mx-auto h-8 w-8 text-muted-foreground" /><h2 className="mt-4 text-lg font-medium">Your notes, in one place</h2><p className="mt-2 text-sm text-muted-foreground">Create a note to collect thoughts, research and useful material.</p><button onClick={() => createNote()} className="mt-5 rounded-full bg-primary px-4 py-2 text-sm text-primary-foreground">Create a note</button></div>}
        </section>
      </div>
    </div>
  );
}
