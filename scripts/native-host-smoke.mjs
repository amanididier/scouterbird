import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { randomUUID } from "node:crypto";

const [desktopPath, nativeHostPath] = process.argv.slice(2);
if (!desktopPath || !nativeHostPath) throw new Error("Usage: node scripts/native-host-smoke.mjs <desktop-executable> <native-host-executable>");
const desktop = spawn(resolve(desktopPath), [], { stdio: "ignore", windowsHide: true });
try {
  let ready = false;
  for (let attempt = 0; attempt < 30; attempt++) {
    if (desktop.exitCode !== null) throw new Error("Desktop app exited before its browser bridge started.");
    try {
      const response = await fetch("http://127.0.0.1:17381/health", { signal: AbortSignal.timeout(1500) });
      if (response.status === 401) { ready = true; break; }
    } catch {}
    await new Promise((r) => setTimeout(r, 1000));
  }
  if (!ready) throw new Error("Desktop bridge did not reject an unauthenticated health request.");

  const request = {
    type: "bridge_request",
    id: randomUUID(),
    path: "/browser-tabs",
    payload: { tabs: [{ title: "ScouterBird native messaging integration test", url: "https://example.com", active: true }] }
  };
  const body = Buffer.from(JSON.stringify(request));
  const frame = Buffer.alloc(body.length + 4);
  frame.writeUInt32LE(body.length, 0);
  body.copy(frame, 4);

  const host = spawn(resolve(nativeHostPath), [], { stdio: ["pipe", "pipe", "inherit"], windowsHide: true });
  const chunks = [];
  host.stdout.on("data", (chunk) => chunks.push(chunk));
  const closed = new Promise((resolveClose, rejectClose) => {
    host.once("error", rejectClose);
    host.once("close", (code) => code === 0 ? resolveClose() : rejectClose(new Error(`Native host exited with code ${code}`)));
  });
  host.stdin.end(frame);
  await closed;
  const output = Buffer.concat(chunks);
  if (output.length < 4) throw new Error("Native host returned no framed response.");
  const length = output.readUInt32LE(0);
  if (length + 4 > output.length) throw new Error("Native host returned a truncated response.");
  const reply = JSON.parse(output.subarray(4, 4 + length).toString("utf8"));
  if (reply.ok !== true || reply.acknowledged !== true) throw new Error(`Authenticated native messaging failed: ${reply.error || "no acknowledgement"}`);
  console.log("PASS: desktop bridge rejects unauthenticated requests and accepts a framed, authenticated native-host browser event.");
} finally {
  desktop.kill();
}
