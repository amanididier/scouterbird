import { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { ArrowUp, BookOpen, ChevronDown, ChevronUp, ClipboardPaste, Copy, FileText, Mic, Paperclip, Plus, RotateCcw, Square, TextCursorInput, X } from "lucide-react";
import { toast } from "sonner";
import { LogoMark } from "@/components/brand/Logo";
import { cn } from "@/lib/utils";
import { getState, matchShortcut, openComposer, newConversation, setState, uid, useStore, writeMessages, type Message } from "@/lib/store";
import { streamDemo } from "@/lib/demo";
import { streamAI, isTauri } from "@/lib/ai";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { extractDocumentText } from "@/lib/documents";

type Ctx = { id: string; label: string; text: string; kind: "file" | "selection" | "page" };
const MAX_FILE = 25_000_000;

export function Composer() {
  const open = useStore((s) => s.composerOpen);
  const settings = useStore((s) => s.settings);
  const activeId = useStore((s) => s.activeId);
  const conv = useStore((s) => s.conversations.find((c) => c.id === s.activeId));
  const sysReduce = useReducedMotion();
  const reduce = settings.reducedMotion || !!sysReduce;

  const [text, setText] = useState("");
  const [ctx, setCtx] = useState<Ctx[]>([]);
  const [streaming, setStreaming] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [live, setLive] = useState<Message | null>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);

  const messages = [...(conv?.messages ?? []), ...(live ? [live] : [])];
  const hasResponse = messages.length > 0;
  const expanded = text.includes("\n") || text.length > 120 || ctx.length > 0;
  useEffect(() => { setCtx([]); }, [activeId]);

  // Global keyboard handling (in the desktop app the open shortcut is registered system-wide by Tauri).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = getState().settings;
      if (s.shortcutsPaused) return;
      if (matchShortcut(e, s.shortcuts.open)) { if (!isTauri()) { e.preventDefault(); openComposer(!getState().composerOpen); } return; }
      if (!getState().composerOpen) return;
      if (matchShortcut(e, s.shortcuts.close)) { e.preventDefault(); openComposer(false); }
      else if (matchShortcut(e, s.shortcuts.newConversation)) { e.preventDefault(); newConversation(); setCtx([]); }
      else if (matchShortcut(e, s.shortcuts.focusInput)) { e.preventDefault(); taRef.current?.focus(); }
      else if (matchShortcut(e, s.shortcuts.copyLatest)) {
        e.preventDefault();
        const last = getState().conversations.find((c) => c.id === getState().activeId)?.messages.filter((m) => m.role === "assistant").at(-1);
        if (last) void navigator.clipboard.writeText(last.content).then(() => toast.success("Latest response copied"));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!isTauri()) return;
    let unlistenState: (() => void) | undefined;
    let unlistenContext: (() => void) | undefined;
    void listen<boolean>("scouterbird://composer-state", (event) => setState((state) => ({ ...state, composerOpen: event.payload }))).then((fn) => { unlistenState = fn; });
    void listen<{ goal?: string; tabs?: { title?: string; url?: string; text?: string; pageText?: string }[] }>("scouterbird://browser-context", (event) => {
      const payload = event.payload;
      const pages = (payload.tabs ?? []).map((tab) => ({
        id: uid(),
        label: `${tab.title || "Browser page"} · ${tab.url || "Open tab"}`,
        kind: "page" as const,
        text: [
          `Page: ${tab.title || "Untitled"}`,
          `URL: ${tab.url || ""}`,
          payload.goal ? `Reading goal: ${payload.goal}` : "",
          tab.text ? `Relevant marked passages:\n${tab.text}` : "",
          tab.pageText ? `Page text:\n${tab.pageText}` : "",
        ].filter(Boolean).join("\n\n"),
      }));
      if (pages.length) {
        setCtx((current) => [...current, ...pages]);
        openComposer(true);
        toast.success(`Added reading context from ${pages.length} browser tab(s)`);
      }
    }).then((fn) => { unlistenContext = fn; });
    return () => { unlistenState?.(); unlistenContext?.(); };
  }, []);
  useEffect(() => {
    if (!isTauri()) return;
    void invoke("configure_global_shortcut", { shortcut: settings.shortcuts.open, paused: settings.shortcutsPaused })
      .catch((error) => toast.error(String(error)));
  }, [settings.shortcuts.open, settings.shortcutsPaused]);
  useEffect(() => {
    if (!isTauri() || window.location.pathname !== "/overlay") return;
    const previousBody = document.body.style.backgroundColor;
    const previousRoot = document.documentElement.style.backgroundColor;
    document.body.style.backgroundColor = "transparent";
    document.documentElement.style.backgroundColor = "transparent";
    return () => { document.body.style.backgroundColor = previousBody; document.documentElement.style.backgroundColor = previousRoot; };
  }, []);
  useEffect(() => {
    if (!isTauri() || !open) return;
    const element = overlayRef.current;
    if (!element) return;
    const resize = () => {
      const rect = element.getBoundingClientRect();
      void invoke("resize_composer", { width: Math.ceil(rect.width) + 48, height: Math.ceil(rect.height) + 24 }).catch(() => undefined);
    };
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    resize();
    return () => observer.disconnect();
  }, [open, settings.composerWidth]);
  useEffect(() => { if (open) requestAnimationFrame(() => taRef.current?.focus()); }, [open]);
  useEffect(() => {
    const ta = taRef.current;
    if (!ta) return;
    ta.style.height = "auto";
    ta.style.height = `${Math.min(ta.scrollHeight, 200)}px`;
  }, [text, open]);
  useEffect(() => { scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight }); }, [live?.content, conv?.messages.length]);

  async function run(history: Message[]) {
    const s = getState().settings;
    const isDemo = s.provider === "demo";
    const context = ctx.map((c) => `[${c.label}]\n${c.text}`).join("\n\n").slice(0, 55_000);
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
      const gen = isDemo ? streamDemo(last, ac.signal) : streamAI({ messages: history, context, provider: s.provider, model: s.model, signal: ac.signal });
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
    }
  }

  function send() {
    const t = text.trim();
    if (!t || streaming) return;
    setText("");
    void run([...(conv?.messages ?? []), { id: uid(), role: "user", content: t }]);
  }

  function regenerate() {
    const msgs = conv?.messages ?? [];
    const lastUser = msgs.map((m) => m.role).lastIndexOf("user");
    if (lastUser >= 0 && !streaming) void run(msgs.slice(0, lastUser + 1));
  }

  async function onFiles(files: FileList | null) {
    for (const f of Array.from(files ?? [])) {
      if (f.size > MAX_FILE) { toast.error(`${f.name} is larger than 25 MB`); continue; }
      try {
        const body = await extractDocumentText(f);
        setCtx((c) => [...c, { id: uid(), label: f.name, text: body, kind: "file" }]);
        toast.success(`Added ${f.name} for reading`);
      } catch (e) {
        toast.error(e instanceof Error ? e.message : `Could not read ${f.name}`);
      }
    }
  }

  async function pasteSelection() {
    if (!settings.selectedText) { toast.error("Selected-text capture is off in Context permissions."); return; }
    try {
      const t = await navigator.clipboard.readText();
      if (!t.trim()) { toast.message("Clipboard is empty — copy the text you selected first."); return; }
      setCtx((c) => [...c, { id: uid(), label: "Selected text", text: t.slice(0, 20000), kind: "selection" }]);
    } catch {
      toast.error("Clipboard access was not allowed.");
    }
  }

  async function copy(t: string, msg = "Copied") {
    await navigator.clipboard.writeText(t);
    toast.success(msg);
  }
  async function insert(t: string) {
    if (!isTauri()) { await copy(t, "Copied — paste into your app"); return; }
    try {
      await invoke("insert_text", { text: t });
      toast.success("Inserted into the previous application");
    } catch (error) {
      await copy(t, "Copied — paste into your app");
      toast.error(String(error));
    }
  }

  const align = settings.position === "bottom-left" ? "left-6" : settings.position === "bottom-right" ? "right-6" : "left-1/2 -translate-x-1/2";
  const anim = reduce ? {} : { initial: { opacity: 0, y: 16, scale: 0.98 }, animate: { opacity: 1, y: 0, scale: 1 }, exit: { opacity: 0, y: 12, scale: 0.98 }, transition: { type: "spring" as const, stiffness: 420, damping: 34 } };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          ref={overlayRef}
          {...anim}
          role="dialog"
          aria-label="ScouterBird composer"
          className={cn("fixed bottom-6 z-50 flex max-w-[calc(100vw-2rem)] flex-col justify-end gap-2", align)}
          style={{ width: settings.composerWidth }}
        >
          {hasResponse && (
            <motion.div layout={!reduce} className="flex flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-composer">
              <div className="flex items-center justify-between border-b border-border px-4 py-2 text-xs text-muted-foreground">
                <span className="inline-flex items-center gap-2"><LogoMark className="h-4 w-4 text-foreground" />{conv?.title ?? "New conversation"}</span>
                <span className="flex items-center gap-1">
                  <button aria-label="New conversation" className="icon-btn" onClick={() => { newConversation(); setCtx([]); }}><Plus className="h-3.5 w-3.5" /></button>
                  <button aria-label={collapsed ? "Expand response" : "Collapse response"} className="icon-btn" onClick={() => setCollapsed((c) => !c)}>
                    {collapsed ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                  </button>
                  <button aria-label="Close composer" className="icon-btn" onClick={() => openComposer(false)}><X className="h-3.5 w-3.5" /></button>
                </span>
              </div>
              {!collapsed && (
                <div ref={scrollRef} className="max-h-[360px] space-y-4 overflow-y-auto px-4 py-4">
                  {messages.map((m, i) => (
                    <div key={m.id} className={m.role === "user" ? "flex justify-end" : ""}>
                      {m.role === "user" ? (
                        <div className="max-w-[85%] rounded-2xl bg-secondary px-3.5 py-2 text-sm whitespace-pre-wrap">{m.content}</div>
                      ) : (
                        <div>
                          {m.demo && <span className="mb-1.5 inline-block rounded-full border border-border px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">Simulated demo response</span>}
                          <div className={cn("prose-sb text-sm", m.error && "text-destructive")}>
                            {m.content ? <ReactMarkdown remarkPlugins={[remarkGfm]}>{m.content}</ReactMarkdown> : <ThinkingDots />}
                          </div>
                          {m.content && !(streaming && m === live) && !m.error && (
                            <div className="mt-2 flex items-center gap-1 text-muted-foreground">
                              <button className="chip-btn" onClick={() => void copy(m.content)}><Copy className="h-3 w-3" />Copy</button>
                              <button className="chip-btn" onClick={() => void insert(m.content)}><TextCursorInput className="h-3 w-3" />Insert</button>
                              {i === messages.length - 1 && <button className="chip-btn" onClick={regenerate}><RotateCcw className="h-3 w-3" />Regenerate</button>}
                              <span className="ml-auto text-[11px]">{m.model}</span>
                            </div>
                          )}
                          {m.error && i === messages.length - 1 && <button className="chip-btn mt-2" onClick={regenerate}><RotateCcw className="h-3 w-3" />Try again</button>}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </motion.div>
          )}

          <motion.div layout={!reduce} className="rounded-[22px] border border-border bg-card shadow-composer">
            {ctx.length > 0 && (
              <div className="flex flex-wrap gap-1.5 px-3 pt-3">
                {ctx.map((c) => (
                  <span key={c.id} className="inline-flex max-w-[220px] items-center gap-1.5 rounded-lg border border-accent-line bg-accent px-2 py-1 text-xs text-accent-foreground" title={c.text.slice(0, 400)}>
                    {c.kind === "file" ? <FileText className="h-3 w-3 shrink-0" /> : <ClipboardPaste className="h-3 w-3 shrink-0" />}
                    <span className="truncate">{c.label}</span>
                    <button aria-label={`Remove ${c.label}`} onClick={() => setCtx((x) => x.filter((y) => y.id !== c.id))}><X className="h-3 w-3" /></button>
                  </span>
                ))}
                <span className="self-center text-[11px] text-muted-foreground">Shared with the AI when you send</span>
              </div>
            )}
            <div className={cn("flex gap-1.5 px-2.5", expanded ? "flex-col py-2.5" : "items-center py-2.5")}>
              <textarea
                ref={taRef}
                rows={1}
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }}
                placeholder="Ask anything..."
                aria-label="Ask anything"
                className={cn("min-h-[40px] flex-1 resize-none bg-transparent px-2 py-2.5 text-[15px] leading-5 outline-hidden placeholder:text-muted-foreground", !expanded && "order-2")}
              />
              <div className={cn("flex items-center gap-0.5", expanded ? "justify-between" : "contents")}>
                <div className={cn("flex items-center gap-0.5", !expanded && "order-1")}>
                  <button aria-label="Add selected text from clipboard" className="icon-btn h-9 w-9" onClick={() => void pasteSelection()}><Plus className="h-[18px] w-[18px]" /></button>
                </div>
                <div className={cn("flex items-center gap-0.5", !expanded && "order-3")}>
                  <input ref={fileRef} type="file" multiple hidden onChange={(e) => { void onFiles(e.target.files); e.target.value = ""; }} />
                  <button aria-label="Read faster" title="Read faster" className="icon-btn h-9 w-9" onClick={() => setText(ctx.length ? "Help me read this material faster. Give me a concise overview, key ideas, important terms, and a short reading guide grounded in the attached material." : "Help me read faster. I will share a document or webpage; explain the main ideas, define important terms, and identify what I should focus on.")}><BookOpen className="h-[18px] w-[18px]" /></button>
                  <button aria-label="Attach file" className="icon-btn h-9 w-9" onClick={() => fileRef.current?.click()}><Paperclip className="h-[18px] w-[18px]" /></button>
                  <button aria-label="Voice input" className="icon-btn h-9 w-9" onClick={() => toast.message("Voice input arrives in a later release.")}><Mic className="h-[18px] w-[18px]" /></button>
                  {streaming ? (
                    <button aria-label="Stop" className="send-btn" onClick={() => abortRef.current?.abort()}><Square className="h-3.5 w-3.5 fill-current" /></button>
                  ) : (
                    <button aria-label="Send" className="send-btn" disabled={!text.trim()} onClick={send}><ArrowUp className="h-[18px] w-[18px]" /></button>
                  )}
                </div>
              </div>
            </div>
          </motion.div>
          {settings.provider === "demo" && <p className="text-center text-[11px] text-muted-foreground">Demo mode — responses are simulated</p>}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function ThinkingDots() {
  return (
    <span className="inline-flex gap-1 py-1" aria-label="Thinking">
      {[0, 1, 2].map((i) => <span key={i} className="h-1.5 w-1.5 animate-pulse rounded-full bg-muted-foreground" style={{ animationDelay: `${i * 150}ms` }} />)}
    </span>
  );
}
