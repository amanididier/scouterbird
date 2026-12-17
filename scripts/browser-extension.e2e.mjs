import { chromium } from "playwright";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const sourceExtensionPath = resolve("extension");
const tempRoot = await mkdtemp(join(tmpdir(), "scouterbird-extension-e2e-"));
const profile = join(tempRoot, "profile");
const extensionPath = join(tempRoot, "extension");
let context;
try {
  await cp(sourceExtensionPath, extensionPath, { recursive: true });
  // Static content scripts need granted host access. Model the user granting
  // the test site in a temporary copy; the shipped manifest keeps this optional.
  const manifestPath = join(extensionPath, "manifest.json");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  delete manifest.optional_host_permissions;
  manifest.host_permissions = ["https://example.com/*"];
  await writeFile(manifestPath, JSON.stringify(manifest, null, 2));
  context = await chromium.launchPersistentContext(profile, {
    headless: false,
    channel: "chromium",
    args: [
      `--disable-extensions-except=${extensionPath}`,
      `--load-extension=${extensionPath}`,
      "--no-first-run",
      "--no-default-browser-check"
    ]
  });
  const page = await context.newPage();
  await page.goto("https://example.com", { waitUntil: "domcontentloaded" });
  // Explicitly inject through the extension service worker. This avoids a race where
  // Chromium has not attached the manifest content script before the first test action.
  const serviceWorker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker");
  await serviceWorker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content.js"] });
  });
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
  console.log("PASS: Chromium loaded the unpacked MV3 extension; Shift+H and desktop messaging highlight page passages, the reading rail clears, and selection exposes Copy.");
} finally {
  if (context) await context.close();
  await rm(tempRoot, { recursive: true, force: true });
}
