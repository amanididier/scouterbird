const $ = (id) => document.getElementById(id);
let tabs = [];
async function loadTabs() {
  tabs = (await chrome.tabs.query({})).filter(t => t.id && /^https?:/.test(t.url || ""));
  const active = tabs.find(t => t.active);
  $("tabs").innerHTML = tabs.map(t => `<label class="tab"><input type="checkbox" data-tab="${t.id}" ${t.active ? "checked" : ""}><span title="${escapeHtml(t.title || t.url)}">${escapeHtml(t.title || t.url)}</span></label>`).join("") || '<p class="muted">No readable web tabs found.</p>';
  $("connection").textContent = "Desktop bridge";
}
function escapeHtml(s) { return String(s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])); }
async function scan(tabIds) {
  const goal = $("goal").value.trim();
  if (!goal) { $("message").textContent = "Add a reading goal so ScouterBird knows what to look for."; $("goal").focus(); return; }
  $("message").textContent = "Reading selected tabs and marking relevant passages…";
  let completed = 0, failures = 0;
  const collected = [];
  for (const tabId of tabIds) {
    const tab = tabs.find(t => t.id === tabId);
    if (!tab) continue;
    try {
      const origin = new URL(tab.url).origin + "/*";
      const granted = await chrome.permissions.contains({origins:[origin]}) || await chrome.permissions.request({origins:[origin]});
      if (!granted) { failures++; continue; }
      await chrome.scripting.executeScript({target:{tabId},files:["content.js"]});
      const result = await chrome.tabs.sendMessage(tabId,{type:"SCOUTER_SCAN",goal});
      if (result?.context) {
        collected.push(result.context);
        completed++;
      } else failures++;
    } catch (e) { failures++; }
  }
  if (collected.length) {
    try {
      const port = chrome.runtime.connectNative("app.scouterbird.bridge");
      port.postMessage({type:"browser-context",payload:{goal,tabs:collected,source:"scouterbird-extension",createdAt:new Date().toISOString()}});
      port.onMessage.addListener(() => {});
      port.onDisconnect.addListener(() => {});
    } catch (e) { /* A missing native host is reported below. */ }
  }
  $("message").textContent = completed ? `Scanned ${completed} tab(s). ${failures ? failures+" tab(s) could not be read. " : ""}Relevant passages are marked on each page. Open ScouterBird to ask questions about them.` : "No tabs could be scanned. Check site permissions and the tab URL.";
}
$("scan-current").addEventListener("click",async()=>{const active=tabs.find(t=>t.active);if(active)await scan([active.id]);});
$("scan-selected").addEventListener("click",async()=>{const ids=[...document.querySelectorAll("[data-tab]:checked")].map(x=>Number(x.dataset.tab));await scan(ids);});
$("select-all").addEventListener("click",()=>{document.querySelectorAll("[data-tab]").forEach(x=>x.checked=true);});
loadTabs();