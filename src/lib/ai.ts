import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { Message, ProviderId } from "@/lib/store";

type StreamPayload = { requestId: string; chunk?: string; done?: boolean; error?: string };
type ChatInput = { messages: Message[]; context: string; provider: ProviderId; model: string; signal: AbortSignal; webSearch?: boolean };

class AsyncTextQueue {
  private values: string[] = [];
  private waiters: { resolve: (value: IteratorResult<string>) => void; reject: (error: Error) => void }[] = [];
  private ended = false;
  private failure: Error | null = null;
  push(value: string) {
    const waiter = this.waiters.shift();
    if (waiter) waiter.resolve({ value, done: false });
    else this.values.push(value);
  }
  close() {
    this.ended = true;
    while (this.waiters.length) this.waiters.shift()!.resolve({ value: "", done: true });
  }
  fail(error: Error) {
    this.failure = error;
    this.ended = true;
    while (this.waiters.length) this.waiters.shift()!.reject(error);
  }
  async next(): Promise<IteratorResult<string>> {
    if (this.values.length) return { value: this.values.shift()!, done: false };
    if (this.failure) throw this.failure;
    if (this.ended) return { value: "", done: true };
    return new Promise((resolve, reject) => this.waiters.push({ resolve, reject }));
  }
  [Symbol.asyncIterator]() { return { next: () => this.next() }; }
}

async function* streamLovable(input: ChatInput): AsyncGenerator<string> {
  if (isTauri()) {
    const requestId = crypto.randomUUID();
    const queue = new AsyncTextQueue();
    const unlisten = await listen<StreamPayload>("scouterbird://ai-stream", (event) => {
      const data = event.payload;
      if (data.requestId !== requestId) return;
      if (data.error) queue.fail(new Error(data.error));
      else if (data.chunk) queue.push(data.chunk);
      if (data.done) queue.close();
    });
    const abort = () => queue.close();
    input.signal.addEventListener("abort", abort, { once: true });
    const command = invoke("lovable_chat", {
      requestId,
      messages: input.messages.map(({ role, content }) => ({ role, content })),
      context: input.context || null,
    }).catch((error) => queue.fail(new Error(String(error))));
    try {
      for await (const chunk of queue) {
        if (input.signal.aborted) return;
        yield chunk;
      }
      await command;
    } finally {
      input.signal.removeEventListener("abort", abort);
      unlisten();
    }
    return;
  }

  const endpoint = import.meta.env.VITE_SCOUTERBIRD_LOVABLE_API_URL || "/api/chat";
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      messages: input.messages.map(({ role, content }) => ({ role, content })),
      ...(input.context ? { context: input.context } : {}),
    }),
    signal: input.signal,
  });
  if (!response.ok || !response.body) throw new Error((await response.text().catch(() => "")) || "Lovable AI is unavailable. Check the connection.");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    const chunk = decoder.decode(value, { stream: true });
    if (chunk) yield chunk;
  }
}

async function* streamGemini(input: ChatInput): AsyncGenerator<string> {
  if (!isTauri()) throw new Error("Gemini BYOK is available in the installed ScouterBird desktop app, where your key can be stored in the operating-system keychain.");
  const key = await invoke<string | null>("get_gemini_api_key");
  if (!key) throw new Error("Add your Gemini API key in Settings → AI provider first.");
  const model = input.model || "gemini-2.5-flash";
  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": key },
    signal: input.signal,
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: "You are ScouterBird, a thoughtful universal AI companion and reading assistant. Help users understand books, documents and webpages faster. Ground claims in the supplied source context, distinguish source facts from your own explanation, and use concise structured Markdown." + (input.context ? "\n\nUser-provided context and browser reading material:\n" + input.context : "") }] },
      contents: input.messages.map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] })),
      ...(input.webSearch ? { tools: [{ google_search: {} }] } : {}),
      generationConfig: { temperature: 0.35 },
    }),
  });
  if (!response.ok || !response.body) {
    const detail = await response.text().catch(() => "");
    throw new Error(detail || `Gemini request failed (${response.status}). Check your key, model and quota.`);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { done, value } = await reader.read();
    buffer += decoder.decode(value || new Uint8Array(), { stream: !done });
    const events = buffer.split("\n\n");
    buffer = events.pop() || "";
    for (const event of events) {
      const line = event.split("\n").find((x) => x.startsWith("data:"));
      if (!line) continue;
      const raw = line.slice(5).trim();
      if (!raw || raw === "[DONE]") continue;
      try {
        const json = JSON.parse(raw);
        const text = json.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text || "").join("");
        if (text) yield text;
      } catch { /* ignore incomplete SSE frames */ }
    }
    if (done) break;
  }
}

export async function* streamAI(input: ChatInput): AsyncGenerator<string> {
  if (input.provider === "gemini") yield* streamGemini(input);
  else if (input.provider === "lovable") yield* streamLovable(input);
  else throw new Error("Select a working AI provider in Settings.");
}

export async function saveGeminiKey(key: string): Promise<void> {
  if (!isTauri()) throw new Error("Install the ScouterBird desktop app to securely save your Gemini key.");
  await invoke("set_gemini_api_key", { apiKey: key });
}
export async function hasGeminiKey(): Promise<boolean> {
  if (!isTauri()) return false;
  return Boolean(await invoke<string | null>("get_gemini_api_key"));
}
export async function deleteGeminiKey(): Promise<void> {
  if (!isTauri()) throw new Error("Gemini key management requires the desktop app.");
  await invoke("delete_gemini_api_key");
}
export { isTauri };