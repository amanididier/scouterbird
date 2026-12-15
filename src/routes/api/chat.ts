import { createFileRoute } from "@tanstack/react-router";
import { streamResponse, GatewayError } from "@lovable.dev/ai-gateway";
import { z } from "zod";

const Body = z.object({
  messages: z.array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().max(60000) })).min(1).max(60),
  context: z.string().max(60000).optional(),
});

const SYSTEM =
  "You are ScouterBird, a concise universal AI companion summoned over the user's desktop apps. Answer directly, use Markdown when helpful, and keep text ready to paste into other apps. When browser sources are supplied, compare them carefully, distinguish their claims, and cite relevant source titles with their URLs as Markdown links.";

export const Route = createFileRoute("/api/chat")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const parsed = Body.safeParse(await request.json().catch(() => null));
        if (!parsed.success) return new Response("Invalid request", { status: 400 });
        const { messages, context } = parsed.data;
        const input = messages.map((m) => ({ role: m.role, content: m.content }));
        try {
          const stream = await streamResponse({
            model: "openai/gpt-6-astra",
            instructions: context ? `${SYSTEM}\n\nUser-shared context:\n${context}` : SYSTEM,
            input,
          });
          const enc = new TextEncoder();
          const body = new ReadableStream({
            async start(ctrl) {
              try {
                for await (const ev of stream) {
                  if (ev.type === "response.output_text.delta") ctrl.enqueue(enc.encode(ev.delta));
                }
              } catch (e) {
                console.error(e);
                ctrl.enqueue(enc.encode("\n\n[[SB_ERROR:The response was interrupted. Please try again.]]"));
              }
              ctrl.close();
            },
          });
          return new Response(body, { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
        } catch (e) {
          console.error(e);
          const status = e instanceof GatewayError && e.httpStatus ? e.httpStatus : 502;
          const msg =
            status === 429 ? "Rate limit reached. Wait a moment and try again." :
            status === 402 ? "AI credits are exhausted for this workspace." :
            "The AI provider is unavailable right now.";
          return new Response(msg, { status });
        }
      },
    },
  },
});
