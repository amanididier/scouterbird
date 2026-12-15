/** Deterministic demo responses, clearly labelled as simulated in the UI. */
const SAMPLES: [RegExp, string][] = [
  [/email|reply|invitation/i, "Here's a polite reply you can use:\n\n> Hi Sam,\n>\n> Thank you for the invitation — I'd be glad to attend. Please let me know if there's anything I should prepare beforehand.\n>\n> Best regards"],
  [/code|function|bug|typescript|js/i, "Here's a small, typed helper:\n\n```ts\nexport function debounce<T extends (...a: never[]) => void>(fn: T, ms = 200) {\n  let t: ReturnType<typeof setTimeout> | undefined;\n  return (...args: Parameters<T>) => {\n    clearTimeout(t);\n    t = setTimeout(() => fn(...args), ms);\n  };\n}\n```\n\nIt delays calls until input has paused for `ms` milliseconds."],
  [/error|fail/i, "__DEMO_ERROR__"],
];
const FALLBACK =
  "This is a **demo response** from ScouterBird's test provider. It streams word by word so you can check:\n\n- the response panel growing upwards\n- Markdown rendering\n- copy, insert and regenerate actions\n\nConnect Lovable AI in Settings for real answers.";

export function demoReply(prompt: string): string {
  return SAMPLES.find(([re]) => re.test(prompt))?.[1] ?? FALLBACK;
}

export async function* streamDemo(prompt: string, signal: AbortSignal) {
  const text = demoReply(prompt);
  if (text === "__DEMO_ERROR__") throw new Error("Demo error: the provider is unavailable. This is a simulated failure for testing.");
  for (const chunk of text.match(/\S+\s*|\s+/g) ?? []) {
    if (signal.aborted) return;
    await new Promise((r) => setTimeout(r, 18));
    yield chunk;
  }
}
