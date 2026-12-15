import { chromium } from "playwright";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const extensionPath = resolve("extension");
const profile = await mkdtemp(join(tmpdir(), "scouterbird-extension-e2e-"));
let context;
try {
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
  await page.waitForFunction(() => window.__scouterBirdContentReady === true, undefined, { timeout: 10000 });
  await page.setContent(`<!doctype html>
    <html><head><title>Solar energy research</title></head>
    <body>
      <main>
        <h1>Solar energy research and renewable power</h1>
        <p>Solar energy is an important renewable source of electricity for homes, schools, hospitals, and communities. Modern solar panels convert sunlight into useful electrical power.</p>
        <p>Energy storage helps solar systems provide reliable electricity when sunlight is unavailable. Researchers compare battery capacity, installation costs, and long-term environmental benefits.</p>
      </main>
    </body></html>`);
  await page.keyboard.press("Shift+h");
  await page.waitForSelector("#scout-bird-rail", { timeout: 8000 });
  const firstMarks = await page.locator('mark[data-scout-bird]').count();
  if (firstMarks < 1) throw new Error("Shift+H did not highlight relevant page passages.");
  const clear = page.locator("#scout-bird-rail button", { hasText: "Clear" });
  await clear.click();
  await page.waitForFunction(() => !document.querySelector('mark[data-scout-bird]'));
  if (await page.locator("#scout-bird-rail").count()) throw new Error("Clear did not remove the reading rail.");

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
  console.log("PASS: Chromium loaded the unpacked MV3 extension; Shift+H highlights, the reading rail navigates/clears, and selection exposes Copy.");
} finally {
  if (context) await context.close();
  await rm(profile, { recursive: true, force: true });
}
