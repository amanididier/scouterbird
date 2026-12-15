import { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { ArrowUp, Check, ChevronDown, ChevronUp, ClipboardPaste, Copy, FileText, Paperclip, Plus, RotateCcw, Square, X } from "lucide-react";
import { toast } from "sonner";
import { LogoMark } from "@/components/brand/Logo";
import { cn } from "@/lib/utils";
import { getState, matchShortcut, openComposer, newConversation, uid, useStore, writeMessages, type Message } from "@/lib/store";
import { streamDemo } from "@/lib/demo";

type Ctx = { id: string; label: string; text: string; kind: "file" | "selection" };
const MAX_FILE = 200_000;

async function* streamLovable(messages: Message[], context: string, signal: AbortSignal) {
  const res = await fetch("/api/chat", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ messages: messages.map(({ role, content }) => ({ role, content })), ...(context ? { context } : {}) }),
    signal,
  });
  if (!res.ok || !res.body) throw new Error((await res.text().catch(() => "")) || "Network error. Check your connection.");
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    yield dec.decode(value, { stream: true });
  }
}

export function Composer({ forceOpen = false }: { forceOpen?: boolean }) {
  const storeOpen = useStore((s) => s.composerOpen);
  const open = forceOpen || storeOpen;
  const settings = useStore((s) => s.settings);
  const activeId = useStore((s) => s.activeId);
  const conv = useStore((s) => s.conversations.find((c) => c.id === s.activeId));
  const sysReduce = useReducedMotion();
  const reduce = settings.reducedMotion || !!sysReduce;

  const [text, setText] = useState("");
  const [ctx, setCtx] = useState<Ctx[]>([]);
  const [streaming, setStreaming] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [think, setThink] = useState(false);
  const [live, setLive] = useState<Message | null>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const messages = [...(conv?.messages ?? []), ...(live ? [live] : [])];
  const hasResponse = messages.length > 0;
  const expanded = text.includes("\n") || text.length > 72 || ctx.length > 0;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = getState().settings;
      if (s.shortcutsPaused || forceOpen) return;
      if (matchShortcut(e, s.shortcuts.open)) { e.preventDefault(); openComposer(!getState().composerOpen); return; }
      if (!getState().composerOpen) return;
      if (matchShortcut(e, s.shortcuts.close)) { e.preventDefault(); openComposer(false); }
      else if (matchShortcut(e, s.shortcuts.newConversation)) { e.preventDefault(); newConversation(); }
      else if (matchShortcut(e, s.shortcuts.focusInput)) { e.preventDefault(); taRef.current?.focus(); }
      else if (matchShortcut(e, s.shortcuts.copyLatest)) {
        e.preventDefault();
        const last = getState().conversations.find((c) => c.id === getState().activeId)?.messages.filter((m) => m.role === "assistant").at(-1);
        if (last) void navigator.clipboard.writeText(last.content).then(() => toast.success("Latest response copied"));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [forceOpen]);

  useEffect(() => { if (open) requestAnimationFrame(() => taRef.current?.focus()); }, [open]);
  useEffect(() => {
    const ta = taRef.current;
    if (!ta) return;
    ta.style.height = "auto";
    ta.style.height = `${Math.min(ta.scrollHeight, 180)}px`;
  }, [text, open]);
  useEffect(() => { scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" }); }, [live?.content, conv?.messages.length]);

  async function run(history: Message[]) {
    const s = getState().settings;
    const isDemo = s.provider === "demo";
    const sharedContext = ctx.map((c) => `[${c.label}]\n${c.text}`).join("\n\n");
    const context = [think ? "Response mode: Think carefully through the problem before answering. Be accurate and explain the reasoning clearly." : "", sharedContext].filter(Boolean).join("\n\n");
    const ac = new AbortController();
    abortRef.current = ac;
    const draft: Message = { id: uid(), role: "assistant", content: "", ...(isDemo ? { demo: true, model: "Demo provider" } : { model: s.model }) };
    let id = writeMessages(activeId, history);
    setLive(draft);
    setStreaming(true);
    setCollapsed(false);
    let content = "";
    try {
      const last = history.at(-1)?.content ?? "";
      const gen = isDemo ? streamDemo(last, ac.signal) : streamLovable(history, context, ac.signal);
      for await (const chunk of gen) {
        content += chunk;
        if (s.streaming) setLive({ ...draft, content });
      }
      const err = /\[\[SB_ERROR:(.*)\]\]$/.exec(content);
      if (err) throw new Error(err[1]);
      if (!content.trim()) throw new Error("The model returned an empty response. Try rephrasing.");
      id = writeMessages(id, [...history, { ...draft, content }]);
    } catch (e) {
      if (ac.signal.aborted) {
        if (content) writeMessages(id, [...history, { ...draft, content: content + "\n\n_Stopped._" }]);
      } else {
        writeMessages(id, [...history, { ...draft, content: e instanceof Error ? e.message : "Something went wrong.", error: true }]);
      }
    } finally {
      setLive(null);
      setStreaming(false);
      setCtx([]);
    }
  }

  function send() {
    const value = text.trim();
    if (!value || streaming) return;
    setText("");
    void run([...(conv?.messages ?? []), { id: uid(), role: "user", content: value }]);
  }

  function regenerate() {
    const msgs = conv?.messages ?? [];
    const lastUser = msgs.map((m) => m.role).lastIndexOf("user");
    if (lastUser >= 0 && !streaming) void run(msgs.slice(0, lastUser + 1));
  }

  async function onFiles(files: FileList | null) {
    for (const file of Array.from(files ?? [])) {
      const textual = file.type.startsWith("text/") || /\.(md|txt|csv|json|ts|tsx|js|py|html|css)$/i.test(file.name);
      if (!textual) { toast.error(`${file.name}: this composer currently accepts text-based files only.`); continue; }
      if (file.size > MAX_FILE) { toast.error(`${file.name} is larger than 200 KB`); continue; }
      setCtx((items) => [...items, { id: uid(), label: file.name, text: awaitFileText(file), kind: "file" }]);
    }
  }

  async function awaitFileText(file: File) {
    return file.text();
  }

  async function pasteSelection() {
    if (!settings.selectedText) { toast.error("Selected-text capture is off in Context permissions."); return; }
    try {
      const value = await navigator.clipboard.readText();
      if (!value.trim()) { toast.message("Clipboard is empty — copy the text you selected first."); return; }
      setCtx((items) => [...items, { id: uid(), label: "Selected text", text: value.slice(0, 20000), kind: "selection" }]);
    } catch {
      toast.error("Clipboard access was not allowed.");
    }
  }

  async function copy(value: string, message = "Copied") {
    await navigator.clipboard.writeText(value);
    toast.success(message);
  }

  const width = forceOpen ? "min(680px, calc(100vw - 32px))" : settings.composerWidth;
  const anim = reduce ? {} : { initial: { opacity: 0, y: 12, scale: 0.985 }, animate: { opacity: 1, y: 0, scale: 1 }, exit: { opacity: 0, y: 8, scale: 0.99 }, transition: { type: "spring" as const, stiffness: 420, damping: 36 } };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          {...anim}
          role="dialog"
          aria-label="ScouterBird composer"
          data-scouterbird-composer
          className={cn("fixed bottom-4 left-1/2 z-50 flex max-w-[calc(100vw-24px)] -translate-x-1/2 flex-col justify-end gap-3", forceOpen && "bottom-0 max-w-full")}
          style={{ width }}
        >
          {hasResponse && (
            <motion.section layout={!reduce} className="overflow-hidden rounded-2xl border border-border/80 bg-card shadow-composer">
              <header className="flex items-center justify-between border-b border-border/70 px-4 py-2.5">
                <div className="flex min-w-0 items-center gap-2 text-xs font-medium text-muted-foreground">
                  <LogoMark className="h-4 w-4 shrink-0 text-foreground" />
                  <span className="truncate">{conv?.title ?? "New conversation"}</span>
                  {streaming && <span className="ml-1 h-1.5 w-1.5 animate-pulse rounded-full bg-link" />}
                </div>
                <div className="flex items-center gap-1">
                  <button aria-label="New conversation" className="icon-btn" onClick={() => newConversation()}><Plus className="h-3.5 w-3.5" /></button>
                  <button aria-label={collapsed ? "Expand response" : "Collapse response"} className="icon-btn" onClick={() => setCollapsed((value) => !value)}>
                    {collapsed ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                  </button>
                  {!forceOpen && <button aria-label="Close composer" className="icon-btn" onClick={() => openComposer(false)}><X className="h-3.5 w-3.5" /></button>}
                </div>
              </header>
              {!collapsed && (
                <div ref={scrollRef} className="max-h-[48vh] space-y-5 overflow-y-auto px-5 py-4">
                  {messages.map((message, index) => (
                    <div key={message.id} className={message.role === "user" ? "flex justify-end" : ""}>
                      {message.role === "user" ? (
                        <div className="max-w-[86%] whitespace-pre-wrap rounded-2xl bg-secondary px-3.5 py-2.5 text-sm leading-relaxed">{message.content}</div>
                      ) : (
                        <div>
                          {message.demo && <span className="mb-2 inline-block rounded-full border border-border px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">Simulated demo response</span>}
                          <div className={cn("prose-sb text-sm leading-relaxed", message.error && "text-destructive")}>
                            {message.content ? <ReactMarkdown remarkPlugins={[remarkGfm]}>{message.content}</ReactMarkdown> : <ThinkingDots />}
                          </div>
                          {message.content && !(streaming && message === live) && !message.error && (
                            <div className="mt-2 flex items-center gap-1 text-muted-foreground">
                              <button className="chip-btn" onClick={() => void copy(message.content)}><Copy className="h-3 w-3" />Copy</button>
                              <button className="chip-btn" onClick={() => void copy(message.content, "Copied — paste into your app with Ctrl+V")}><ClipboardPaste className="h-3 w-3" />Copy for paste</button>
                              {index === messages.length - 1 && <button className="chip-btn" onClick={regenerate}><RotateCcw className="h-3 w-3" />Regenerate</button>}
                              <span className="ml-auto text-[11px]">{message.model}</span>
                            </div>
                          )}
                          {message.error && index === messages.length - 1 && <button className="chip-btn mt-2" onClick={regenerate}><RotateCcw className="h-3 w-3" />Try again</button>}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </motion.section>
          )}

          <motion.section layout={!reduce} className="rounded-[26px] border border-border/80 bg-card shadow-composer">
            {ctx.length > 0 && (
              <div className="flex flex-wrap gap-2 px-4 pt-3">
                {ctx.map((item) => (
                  <span key={item.id} className="inline-flex max-w-[220px] items-center gap-1.5 rounded-full border border-accent-line bg-accent px-2.5 py-1 text-xs text-accent-foreground" title={item.text.slice(0, 400)}>
                    {item.kind === "file" ? <FileText className="h-3 w-3 shrink-0" /> : <ClipboardPaste className="h-3 w-3 shrink-0" />}
                    <span className="truncate">{item.label}</span>
                    <button aria-label={`Remove ${item.label}`} onClick={() => setCtx((items) => items.filter((entry) => entry.id !== item.id))}><X className="h-3 w-3" /></button>
                  </span>
                ))}
              </div>
            )}
            <textarea
              ref={taRef}
              rows={1}
              value={text}
              onChange={(event) => setText(event.target.value)}
              onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); send(); } }}
              placeholder="Ask anything"
              aria-label="Ask ScouterBird anything"
              className="block max-h-[180px] min-h-[54px] w-full resize-none bg-transparent px-5 pb-2 pt-4 text-[15px] leading-6 outline-none placeholder:text-muted-foreground/80"
            />
            <div className="flex items-center justify-between px-3 pb-3">
              <div className="flex items-center gap-1.5">
                <input ref={fileRef} type="file" multiple hidden onChange={(event) => { void onFiles(event.target.files); event.target.value = ""; }} />
                <button aria-label="Add context from clipboard" title="Add selected text" className="flex h-9 w-9 items-center justify-center rounded-full text-muted-foreground transition hover:bg-secondary hover:text-foreground" onClick={() => void pasteSelection()}>
                  <Plus className="h-5 w-5" />
                </button>
                <button aria-label="Think mode" aria-pressed={think} title="Think mode" onClick={() => setThink((value) => !value)} className={cn("inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-medium transition", think ? "bg-accent text-accent-foreground" : "text-muted-foreground hover:bg-secondary hover:text-foreground")}>
                  <span className="text-sm">✳</span>Think {think && <Check className="h-3 w-3" />}
                </button>
              </div>
              <div className="flex items-center gap-1.5">
                <button aria-label="Attach file" title="Attach text file" className="flex h-9 w-9 items-center justify-center rounded-full text-muted-foreground transition hover:bg-secondary hover:text-foreground" onClick={() => fileRef.current?.click()}>
                  <Paperclip className="h-[18px] w-[18px]" />
                </button>
                {streaming ? (
                  <button aria-label="Stop generating" title="Stop" className="flex h-9 w-9 items-center justify-center rounded-full bg-foreground text-background transition hover:opacity-80" onClick={() => abortRef.current?.abort()}><Square className="h-3.5 w-3.5 fill-current" /></button>
                ) : (
                  <button aria-label="Send message" title="Send message" disabled={!text.trim()} onClick={send} className="flex h-9 w-9 items-center justify-center rounded-full bg-link text-white transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-35"><ArrowUp className="h-[18px] w-[18px]" /></button>
                )}
              </div>
            </div>
          </motion.section>
          {settings.provider === "demo" && <p className="text-center text-[11px] text-muted-foreground">Demo mode — responses are simulated</p>}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function ThinkingDots() {
  return (
    <span className="inline-flex gap-1 py-1" aria-label="Thinking">
      {[0, 1, 2].map((index) => <span key={index} className="h-1.5 w-1.5 animate-pulse rounded-full bg-muted-foreground" style={{ animationDelay: `${index * 150}ms` }} />)}
    </span>
  );
}
