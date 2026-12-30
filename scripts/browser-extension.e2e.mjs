import { chromium } from "playwright";
import { createServer } from "node:http";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const sourceExtensionPath = resolve("extension");
const tempRoot = await mkdtemp(join(tmpdir(), "scouterbird-extension-e2e-"));
const profile = join(tempRoot, "profile");
const extensionPath = join(tempRoot, "extension");
let context;
const bridgeToken = "scouterbird-e2e-bridge-token-".padEnd(64, "x");
let pairingCount = 0;
let tabDeliveryCount = 0;
let contextDeliveryCount = 0;
let commandPollCount = 0;
let scanCommandAcknowledged = false;
let lastCommandResult;
let deliveredTabsPayload;
const contextEvents = [];
const contextWaiters = [];
const nextContextDelivery = () => new Promise(resolve => {
  if (contextEvents.length) resolve(contextEvents.shift());
  else contextWaiters.push(resolve);
});
let resolveBridgeDelivery;
const bridgeDelivery = new Promise(resolve => { resolveBridgeDelivery = resolve; });
const pageServer = createServer((_req, res) => { res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end("<!doctype html><html><head><title>ScouterBird E2E</title></head><body><main><h1>Extension integration test</h1></main></body></html>"); });
const bridgeServer = createServer(async (req, res) => {
  const origin = req.headers.origin || "";
  res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
  res.setHeader("Access-Control-Allow-Private-Network", "true");
  res.setHeader("Vary", "Origin");
  if (origin !== "chrome-extension://pcbccafkdnhndbjmbcpfiolbeieaplll") { res.writeHead(403).end(); return; }
  if (req.method === "OPTIONS") { res.writeHead(204).end(); return; }
  let body = "";
  for await (const chunk of req) body += chunk;
  if (req.url === "/browser-pair" && req.method === "POST") { pairingCount++; res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ ok: true, token: bridgeToken })); return; }
  if (req.headers.authorization !== "Bearer " + bridgeToken) { res.writeHead(401, { "Content-Type": "application/json" }).end(JSON.stringify({ ok: false, error: "Unauthorized test client" })); return; }
  if (req.url === "/browser-tabs" && req.method === "POST") {
    const payload = JSON.parse(body || "{}");
    if (!Array.isArray(payload.tabs) || !payload.eventId) { res.writeHead(400, { "Content-Type": "application/json" }).end(JSON.stringify({ ok: false, error: "Invalid tab event" })); return; }
    deliveredTabsPayload = payload;
    // Keep the initial tab snapshot in flight long enough for the desktop scan
    // command to enqueue page content concurrently. This exercises the outbox
    // race where a new event arrives after a flush has taken its first snapshot.
    setTimeout(() => {
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ ok: true, acknowledged: true }));
      tabDeliveryCount++;
      resolveBridgeDelivery();
    }, 1800);
    return;
  }
  if (req.url === "/browser-context" && req.method === "POST") {
    const payload = JSON.parse(body || "{}");
    if (!Array.isArray(payload.tabs) || !payload.eventId) { res.writeHead(400, { "Content-Type": "application/json" }).end(JSON.stringify({ ok: false, error: "Invalid browser context event" })); return; }
    res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ ok: true, acknowledged: true }));
    contextDeliveryCount++;
    const waiter = contextWaiters.shift();
    if (waiter) waiter(payload); else contextEvents.push(payload);
    return;
  }
  if (req.url === "/browser-command-result" && req.method === "POST") {
    const payload = JSON.parse(body || "{}");
    lastCommandResult = payload.result;
    scanCommandAcknowledged = true;
    res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ ok: true, acknowledged: true }));
    return;
  }
  if (req.url === "/browser-command-poll" && req.method === "POST") {
    const command = scanCommandAcknowledged ? null : { id: "e2e-scan-all", action: "scan_tabs", goal: "" };
    res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ ok: true, sessionId: "e2e-session", command }));
    return;
  }
  res.writeHead(404, { "Content-Type": "application/json" }).end(JSON.stringify({ ok: false, error: "Not found" }));
});
try {
  await new Promise((resolve, reject) => { bridgeServer.once("error", reject); bridgeServer.listen(17381, "127.0.0.1", resolve); });
  await new Promise((resolve, reject) => { pageServer.once("error", reject); pageServer.listen(17382, "127.0.0.1", resolve); });
  await cp(sourceExtensionPath, extensionPath, { recursive: true });
  // Static content scripts need granted host access. Model the user granting
  // the test site in a temporary copy; the shipped manifest keeps this optional.
  const manifestPath = join(extensionPath, "manifest.json");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  delete manifest.optional_host_permissions;
  manifest.host_permissions = ["http://127.0.0.1/*"];
  await writeFile(manifestPath, JSON.stringify(manifest, null, 2));
  context = await chromium.launchPersistentContext(profile, {
    headless: true,
    channel: "chromium",
    args: [
      `--disable-extensions-except=${extensionPath}`,
      `--load-extension=${extensionPath}`,
      "--no-first-run",
      "--no-default-browser-check"
    ]
  });
  const page = await context.newPage();
  await page.goto("http://127.0.0.1:17382", { waitUntil: "domcontentloaded" });
  // Explicitly inject through the extension service worker. This avoids a race where
  // Chromium has not attached the manifest content script before the first test action.
  const serviceWorker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker");
  await serviceWorker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content.js"] });
  });
  // Ask the extension to run its public recovery handshake. This exercises the
  // same production pairing + initial tab snapshot path without relying on
  // browser lifecycle timing for onInstalled/onStartup events.
  const reconnect = await serviceWorker.evaluate(async () => {
    try { await recover(); return { ok: true }; }
    catch (error) { return { ok: false, error: String(error) }; }
  });
  if (!reconnect?.ok) throw new Error(`Extension bridge recovery failed: ${reconnect?.error || "unknown error"}`);
  await Promise.race([
    bridgeDelivery,
    new Promise((_, reject) => setTimeout(() => reject(new Error(`Extension recovery completed but no authenticated tab snapshot arrived (pairings: ${pairingCount}, deliveries: ${tabDeliveryCount}).`)), 12000))
  ]);
  if (pairingCount < 1 || tabDeliveryCount < 1) throw new Error("Direct extension-to-desktop HTTP pairing or authenticated delivery failed.");
  if (!deliveredTabsPayload.tabs.some(tab => tab.url === "http://127.0.0.1:17382/" && tab.active)) throw new Error("The authenticated browser snapshot did not include the active test tab and its URL.");
  await serviceWorker.evaluate(async () => { await pollDesktopCommands(); });
  const scannedContext = await Promise.race([nextContextDelivery(), new Promise((_, reject) => setTimeout(() => reject(new Error("The desktop scan_tabs command did not capture the open webpage. Polls: " + commandPollCount + "; command result: " + JSON.stringify(lastCommandResult) + "; context events: " + contextDeliveryCount)), 10000))]);
  if (!scannedContext.tabs?.some(tab => tab.url === "http://127.0.0.1:17382/" && String(tab.text || "").includes("Extension integration test"))) throw new Error("The all-tabs scan did not deliver the page contents and source URL.");
  // Content scripts run in Chrome's isolated world; verify injection through UI behavior below.
  // Keep the existing example.com document alive: page.setContent() navigates to
  // about:blank and discards the extension content script we just injected.
  await page.evaluate(() => {
    document.title = "Solar energy research";
    document.body.innerHTML = `
      <main>
        <h1>Solar energy research and renewable power</h1>
        <p>Solar energy is an important renewable source of electricity for homes, schools, hospitals, and communities. Modern solar panels convert sunlight into useful electrical power.</p>
        <p>Energy storage helps solar systems provide reliable electricity when sunlight is unavailable. Researchers compare battery capacity, installation costs, and long-term environmental benefits.</p>
      </main>`;
  });
  await page.keyboard.press("Shift+h");
  await page.waitForSelector("#scout-bird-rail", { timeout: 8000 });
  const firstMarks = await page.locator('mark[data-scout-bird]').count();
  if (firstMarks < 1) throw new Error("Shift+H did not highlight relevant page passages.");
  const clear = page.locator("#scout-bird-rail button", { hasText: "Clear" });
  await clear.click();
  await page.waitForFunction(() => !document.querySelector('mark[data-scout-bird]'));
  if (await page.locator("#scout-bird-rail").count()) throw new Error("Clear did not remove the reading rail.");

  // Exercise the same message path used by the desktop-to-extension highlight command.
  const commandResult = await serviceWorker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    return chrome.tabs.sendMessage(tab.id, {
      type: "SCOUTER_HIGHLIGHT",
      goal: "solar energy renewable electricity battery storage"
    });
  });
  if (!commandResult?.ok || commandResult.count < 1) throw new Error("Desktop highlight command did not apply any page highlights.");
  await page.waitForSelector('mark[data-scout-bird]');
  await page.evaluate(() => document.querySelector("#scout-bird-rail button:last-child")?.click());
  await page.waitForFunction(() => !document.querySelector('mark[data-scout-bird]'));

  await page.evaluate(() => {
    const textNode = [...document.querySelectorAll("p")][0].firstChild;
    const range = document.createRange();
    range.setStart(textNode, 0);
    range.setEnd(textNode, Math.min(42, textNode.textContent.length));
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  });
  await page.waitForSelector("#scout-bird-selection button", { timeout: 5000 });
  const copyLabel = await page.locator("#scout-bird-selection button").first().innerText();
  if (copyLabel !== "Copy") throw new Error("Selection action pill did not expose the Copy action.");
  await page.locator("#scout-bird-selection button", { hasText: "Send to ScouterBird" }).click();
  const selectionPayload = await Promise.race([
    nextContextDelivery(),
    new Promise((_, reject) => setTimeout(() => reject(new Error("Selected text was not delivered to the desktop bridge.")), 8000))
  ]);
  const deliveredSelection = selectionPayload.tabs?.[0]?.selection || selectionPayload.tabs?.[0]?.text || "";
  if (!deliveredSelection || !selectionPayload.tabs?.[0]?.url?.startsWith("http://127.0.0.1:17382")) throw new Error("The selected passage did not arrive with its source URL.");
  if (contextDeliveryCount < 2) throw new Error("The scanned page and selected passage were not both acknowledged by the desktop bridge.");
  console.log("PASS: Chromium paired with the desktop bridge, delivered active-tab metadata, scanned all readable tabs, highlighted and cleared page passages, and sent selected text with its source URL.");
} finally {
  if (context) await context.close();
  if (pageServer.listening) await new Promise(resolve => pageServer.close(resolve));
  if (bridgeServer.listening) await new Promise(resolve => bridgeServer.close(resolve));
  await rm(tempRoot, { recursive: true, force: true });
}
