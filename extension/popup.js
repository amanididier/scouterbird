const $ = (id) => document.getElementById(id);
let tabs = [];
async function loadTabs() {
  tabs = (await chrome.tabs.query({})).filter(t => t.id && /^https?:/.test(t.url || ""));
  const active = tabs.find(t => t.active);
  $("tabs").innerHTML = tabs.map(t => `<label class="tab"><input type="checkbox" data-tab="${t.id}" ${t.active ? "checked" : ""}><span title="${escapeHtml(t.title || t.url)}">${escapeHtml(t.title || t.url)}</span></label>`).join("") || '<p class="muted">No readable web tabs found.</p>';
  $("connection").textContent = "Desktop bridge";
}
function escapeHtml(s) { return String(s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])); }
async function rankPassagesWithLovable(goal, passages) {
  if (!passages.length) return [];
  const endpoint = "https://id-preview--4726f3a5-fdb6-40f4-9301-32b839fc7fe4.lovable.app/api/chat";
  const prompt = "Rank these exact webpage passages for relevance to the user's reading goal. Return ONLY valid JSON: {\"passages\":[{\"text\":\"exact passage text\",\"relevance\":0,\"reason\":\"short reason\"}]}. Preserve passage text verbatim. Use 80-100 for highly relevant, 66-79 for strongly relevant, 50-65 for possibly useful, below 50 for low relevance. Low relevance does not mean useless. Goal: " + goal + "\nPassages: " + JSON.stringify(passages.slice(0, 24));
  const response = await fetch(endpoint, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ messages: [{ role: "user", content: prompt }], context: "You are a careful research reading assistant. Score relevance, not truth or quality." }) });
  if (!response.ok) throw new Error("Lovable reading rank failed: " + response.status);
  const raw = (await response.text()).trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  const parsed = JSON.parse(raw);
  return Array.isArray(parsed.passages) ? parsed.passages.filter(x => typeof x.text === "string" && Number.isFinite(Number(x.relevance))).map(x => ({ text: x.text, relevance: Math.max(0, Math.min(100, Number(x.relevance))), reason: String(x.reason || "") })) : [];
}
async function scan(tabIds) {
  const goal = $("goal").value.trim();
  if (!goal) { $("message").textContent = "Add a reading goal so ScouterBird knows what to look for."; $("goal").focus(); return; }
  $("message").textContent = "Reading selected tabs and marking relevant passages…";
  const selectedTabs = tabIds.map((id) => tabs.find((tab) => tab.id === id)).filter(Boolean);
  const origins = [...new Set(selectedTabs.map((tab) => new URL(tab.url).origin + "/*"))];
  if (origins.length && !(await chrome.permissions.request({ origins }))) { $("message").textContent = "Site access was not granted. No tabs were read."; return; }
  let completed = 0, failures = 0;
  const collected = [];
  for (const tabId of tabIds) {
    const tab = tabs.find(t => t.id === tabId);
    if (!tab) continue;
    try {
      await chrome.scripting.executeScript({target:{tabId},files:["content.js"]});
      const result = await chrome.tabs.sendMessage(tabId,{type:"SCOUTER_SCAN",goal});
      if (result?.context) {
        let context = result.context;
        try {
          const ranked = await rankPassagesWithLovable(goal, context.passages || []);
          if (ranked.length) {
            const applied = await chrome.tabs.sendMessage(tabId, { type: "SCOUTER_APPLY_SCORES", scores: ranked });
            if (applied?.context) context = applied.context;
          }
        } catch (e) { /* Keep local relevance markers when hosted AI ranking is unavailable. */ }
        collected.push(context);
        completed++;
      } else failures++;
    } catch (e) { failures++; }
  }
  let forwarded = false;
  if (collected.length) {
    try {
      const port = chrome.runtime.connectNative("app.scouterbird.bridge");
      await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error("Desktop bridge timed out")), 4000);
        port.onMessage.addListener((reply) => {
          clearTimeout(timeout);
          if (reply?.ok) resolve(true);
          else reject(new Error(reply?.error || "Desktop app did not accept the context"));
          port.disconnect();
        });
        port.onDisconnect.addListener(() => {
          clearTimeout(timeout);
          if (!forwarded) reject(new Error(chrome.runtime.lastError?.message || "Native messaging host disconnected"));
        });
        port.postMessage({type:"browser-context",payload:{goal,tabs:collected,source:"scouterbird-extension",createdAt:new Date().toISOString()}});
      });
      forwarded = true;
    } catch (e) {
      $("message").textContent = `Scanned ${completed} tab(s) and highlighted passages, but couldn't send them to ScouterBird. Install/register the native messaging host and keep the desktop app open. ${String(e)}`;
      return;
    }
  }
  $("message").textContent = completed ? `Scanned ${completed} tab(s). ${failures ? failures+" tab(s) could not be read. " : ""}${forwarded ? "Reading context sent to ScouterBird." : "Passages are highlighted on the page."}` : "No tabs could be scanned. Check site permissions and the tab URL.";
}
$("scan-current").addEventListener("click",async()=>{const active=tabs.find(t=>t.active);if(active)await scan([active.id]);});
$("scan-selected").addEventListener("click",async()=>{const ids=[...document.querySelectorAll("[data-tab]:checked")].map(x=>Number(x.dataset.tab));await scan(ids);});
$("select-all").addEventListener("click",()=>{document.querySelectorAll("[data-tab]").forEach(x=>x.checked=true);});
loadTabs();