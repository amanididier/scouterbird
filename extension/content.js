(() => {
  if (window.__scouterBirdContentReady) return;
  window.__scouterBirdContentReady = true;

  const COLORS = {
    green: "rgba(74,181,117,.25)", blue: "rgba(83,164,235,.25)",
    yellow: "rgba(242,199,83,.30)", red: "rgba(220,105,105,.20)", purple: "rgba(151,120,220,.25)"
  };
  const STOP = new Set("the and for with that this from into about your what when where which have will would could should there their".split(" "));
  const clean = value => String(value || "").replace(/\s+/g, " ").trim();
  const terms = value => [...new Set((String(value || "").toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || []))].filter(word => !STOP.has(word));

  function relevance(text, goal) {
    const wanted = terms(goal);
    if (!wanted.length) return 0;
    const source = clean(text).toLowerCase();
    const found = wanted.filter(word => source.includes(word));
    const coverage = found.length / wanted.length;
    const density = Math.min(1, found.length / Math.max(1, Math.sqrt(source.length / 35)));
    return Math.round(Math.min(1, coverage * .82 + density * .18) * 100);
  }

  function clearMarks() {
    document.querySelectorAll("mark[data-scout-bird]").forEach(mark => {
      const parent = mark.parentNode;
      if (parent) { parent.replaceChild(document.createTextNode(mark.textContent || ""), mark); parent.normalize(); }
    });
    document.getElementById("scout-bird-rail")?.remove();
  }

  function ensureStyle() {
    if (document.getElementById("scouterbird-reading-style")) return;
    const style = document.createElement("style");
    style.id = "scouterbird-reading-style";
    style.textContent = `
      mark[data-scout-bird]{color:inherit;border-radius:3px;padding:0 .04em;-webkit-box-decoration-break:clone;box-decoration-break:clone}
      #scout-bird-rail{position:fixed;z-index:2147483646;right:14px;top:50%;transform:translateY(-50%);width:218px;display:flex;flex-direction:column;gap:9px;padding:12px;background:rgba(255,255,255,.82);border:1px solid rgba(30,41,59,.12);border-radius:17px;box-shadow:0 12px 36px rgba(15,23,42,.16);backdrop-filter:blur(22px) saturate(1.35);-webkit-backdrop-filter:blur(22px) saturate(1.35);font:12px/1.4 system-ui;color:#20242b}
      #scout-bird-rail .scout-rail-heading{display:flex;align-items:center;justify-content:space-between}#scout-bird-rail strong{font-size:10px;letter-spacing:.08em}
      #scout-bird-rail .scout-count{font-size:11px;color:#667085;font-variant-numeric:tabular-nums}
      #scout-bird-rail .scout-progress{height:3px;background:rgba(100,116,139,.16);border-radius:8px;overflow:hidden}#scout-bird-rail .scout-progress span{display:block;height:100%;background:#4b9ee8;transition:width .22s ease}
      #scout-bird-rail .scout-category{align-self:flex-start;border-radius:999px;padding:3px 8px;background:#eaf2ff;color:#245d9b;font-size:10px;font-weight:650}
      #scout-bird-rail .scout-category[data-kind="definition"]{background:#eeeaff;color:#6444a5}#scout-bird-rail .scout-category[data-kind="evidence"]{background:#e7f5ec;color:#287347}#scout-bird-rail .scout-category[data-kind="detail"]{background:#fff4d9;color:#856016}
      #scout-bird-rail .scout-excerpt{margin:0;color:#465467;font-size:11px;max-height:58px;overflow:hidden}
      #scout-bird-rail .scout-navigation{display:flex;align-items:center;gap:5px}#scout-bird-rail button{border:1px solid rgba(100,116,139,.15);background:rgba(255,255,255,.65);cursor:pointer;padding:5px 9px;border-radius:9px;color:inherit;font:12px system-ui}
      #scout-bird-rail button:hover,#scout-bird-selection button:hover{background:#edf4fb}#scout-bird-rail button:disabled{opacity:.35;cursor:default}
      #scout-bird-rail .scout-navigation button:first-child,#scout-bird-rail .scout-navigation button:nth-child(2){flex:1;font-size:15px}
      #scout-bird-rail .scout-clear{font-size:10px}#scout-bird-rail .scout-rail-close{border:0;background:transparent;padding:1px 5px;font-size:18px;color:#778195}
      #scout-bird-selection{position:absolute;z-index:2147483647;display:flex;gap:4px;padding:5px;background:#20242b;color:#fff;border:1px solid #454b55;border-radius:10px;box-shadow:0 5px 22px #0003;font:12px system-ui}
      #scout-bird-selection button{border:0;border-radius:6px;padding:6px 9px;background:transparent;color:inherit;cursor:pointer;font:inherit}
    `;
    document.documentElement.append(style);
  }

  function showRail(items) {
    document.getElementById("scout-bird-rail")?.remove();
    let activeIndex = 0;
    const rail = document.createElement("div"); rail.id = "scout-bird-rail";
    const heading = document.createElement("div"); heading.className = "scout-rail-heading";
    const title = document.createElement("strong"); title.textContent = "SCOUTERBIRD";
    const close = document.createElement("button"); close.className = "scout-rail-close"; close.textContent = "×"; close.setAttribute("aria-label", "Close highlights"); close.addEventListener("click", clearMarks);
    heading.append(title, close);
    const progress = document.createElement("div"); progress.className = "scout-progress";
    const progressFill = document.createElement("span"); progress.append(progressFill);
    const counter = document.createElement("span"); counter.className = "scout-count";
    const category = document.createElement("span"); category.className = "scout-category";
    const excerpt = document.createElement("p"); excerpt.className = "scout-excerpt";
    const controls = document.createElement("div"); controls.className = "scout-navigation";
    const previous = document.createElement("button"); previous.textContent = "←"; previous.title = "Previous highlight";
    const next = document.createElement("button"); next.textContent = "→"; next.title = "Next highlight";
    const clear = document.createElement("button"); clear.className = "scout-clear"; clear.textContent = "Clear";
    function focus(index) {
      activeIndex = (index + items.length) % items.length;
      const item = items[activeIndex];
      counter.textContent = (activeIndex + 1) + " / " + items.length;
      progressFill.style.width = ((activeIndex + 1) / items.length * 100) + "%";
      category.textContent = item.category || "Relevant passage";
      category.dataset.kind = item.categoryKey || item.color;
      excerpt.textContent = item.text.slice(0, 150) + (item.text.length > 150 ? "…" : "");
      item.element.scrollIntoView({behavior:"smooth",block:"center"});
      item.element.animate([{outline:"2px solid rgba(75,158,232,.9)",outlineOffset:"3px"},{outline:"2px solid transparent",outlineOffset:"3px"}],{duration:1000});
      [...rail.querySelectorAll(".scout-navigation button")].forEach(button => button.disabled = items.length < 2);
    }
    previous.addEventListener("click", () => focus(activeIndex - 1));
    next.addEventListener("click", () => focus(activeIndex + 1));
    clear.addEventListener("click", clearMarks);
    controls.append(previous, next, clear);
    rail.append(heading, counter, progress, category, excerpt, controls);
    document.documentElement.append(rail);
    focus(0);
  }

  function defaultGoal() {
    const headings = [...document.querySelectorAll("h1,h2,h3")].slice(0, 12).map(node => clean(node.innerText)).join(" ");
    return clean([document.title, document.querySelector('meta[name="description"]')?.content, headings].filter(Boolean).join(" ")).slice(0, 700);
  }

  function highlight(goal) {
    clearMarks(); ensureStyle();
    let structured = null;
    const prefix = "SCOUTERBIRD_HIGHLIGHT_V1\\n";
    if (String(goal || "").startsWith(prefix)) { try { structured = JSON.parse(String(goal).slice(prefix.length)); } catch { structured = null; } }
    const target = clean(structured?.request || goal) || defaultGoal();
    const candidates = [...document.querySelectorAll("p,li,blockquote,h1,h2,h3,h4,td,figcaption")]
      .filter(element => {
        const rect = element.getBoundingClientRect(), text = clean(element.innerText);
        return text.length > 55 && text.length < 1800 && rect.width > 0 && rect.height > 0 &&
          !element.closest("nav,footer,header,aside,[role=navigation],script,style,[contenteditable=true]");
      });
    let items;
    if (Array.isArray(structured?.passages) && structured.passages.length) {
      const normalized = value => clean(value).toLocaleLowerCase();
      const selected = structured.passages.map(value => {
        if (typeof value === "string") return { text: clean(value), category: "key-idea" };
        return { text: clean(value?.text), category: ["key-idea","evidence","definition","detail"].includes(value?.category) ? value.category : "key-idea" };
      }).filter(value => value.text);
      items = candidates.flatMap(element => {
        const text = clean(element.innerText), lower = normalized(text);
        return selected.filter(passage => lower.includes(normalized(passage.text)) || normalized(passage.text).includes(lower))
          .map(matched => ({element,text,score:100,category:matched.category === "key-idea" ? "Key idea" : matched.category[0].toUpperCase() + matched.category.slice(1),categoryKey:matched.category,quote:matched.text}));
      }).slice(0,35);
      if (!items.length) items = candidates.map(element => ({element,text:clean(element.innerText),score:relevance(element.innerText,target)}))
        .filter(item => item.score > 0).sort((a,b) => b.score-a.score).slice(0,35);
    } else {
      items = candidates.map(element => ({element,text:clean(element.innerText),score:relevance(element.innerText,target)}))
        .filter(item => item.score > 0).sort((a,b) => b.score-a.score).slice(0,35);
    }
    items.forEach(item => {
      const passage = item.text.toLowerCase();
      if (!item.categoryKey) {
        if (/\b(is defined as|refers to|means that|is the process of|can be defined)\b/.test(passage)) { item.category = "Definition"; item.categoryKey = "definition"; }
        else if (/\b(according to|study found|research shows|data show|percent|%|increased by|decreased by|compared with|results indicate)\b/.test(passage) || /\d+(\.\d+)?%/.test(passage)) { item.category = "Evidence"; item.categoryKey = "evidence"; }
        else if (/\b(for example|such as|including|specifically|in particular|notably)\b/.test(passage)) { item.category = "Detail"; item.categoryKey = "detail"; }
        else { item.category = "Key idea"; item.categoryKey = "key-idea"; }
      }
      item.color = item.categoryKey === "definition" ? "purple" : item.categoryKey === "evidence" ? "green" : item.categoryKey === "detail" ? "yellow" : "blue";
      const walker = document.createTreeWalker(item.element, NodeFilter.SHOW_TEXT, {
        acceptNode(node) {
          if (!node.nodeValue?.trim() || node.parentElement?.closest("script,style,noscript,textarea,input,button,select,[contenteditable=true],mark[data-scout-bird]")) return NodeFilter.FILTER_REJECT;
          return NodeFilter.FILTER_ACCEPT;
        }
      });
      const nodes=[]; while(walker.nextNode()) nodes.push(walker.currentNode);
      const quote = typeof item.quote === "string" ? item.quote.trim() : "";
      const fullText = nodes.map(node => node.nodeValue || "").join("");
      const start = quote ? fullText.toLocaleLowerCase().indexOf(quote.toLocaleLowerCase()) : -1;
      if (start >= 0) {
        function locate(offset) {
          let remaining = offset;
          for (const node of nodes) {
            const length = node.nodeValue?.length || 0;
            if (remaining <= length) return { node, offset: remaining };
            remaining -= length;
          }
          const last = nodes[nodes.length - 1];
          return last ? { node: last, offset: last.nodeValue?.length || 0 } : null;
        }
        const from = locate(start), to = locate(start + quote.length);
        if (from && to) {
          const range = document.createRange();
          range.setStart(from.node, from.offset); range.setEnd(to.node, to.offset);
          const mark = document.createElement("mark");
          mark.dataset.scoutBird = "1"; mark.style.backgroundColor = COLORS[item.color];
          mark.append(range.extractContents()); range.insertNode(mark);
        }
      } else {
        nodes.forEach(node => { const mark=document.createElement("mark"); mark.dataset.scoutBird="1"; mark.style.backgroundColor=COLORS[item.color]; node.parentNode?.replaceChild(mark,node); mark.appendChild(node); });
      }
    });
    if (items.length) showRail(items);
    return items;
  }

  let selectionPill;
  function removeSelectionPill(){ selectionPill?.remove(); selectionPill=undefined; }
  function showSelectionPill() {
    const selection=window.getSelection(), text=clean(selection?.toString());
    if (!text || text.length < 2 || !selection?.rangeCount) { removeSelectionPill(); return; }
    const range=selection.getRangeAt(0), rect=range.getBoundingClientRect();
    if (!rect.width && !rect.height) return;
    ensureStyle(); removeSelectionPill();
    const pill=document.createElement("div"); pill.id="scout-bird-selection";
    const copy=document.createElement("button"); copy.textContent="Copy";
    copy.addEventListener("mousedown", event => event.preventDefault());
    copy.addEventListener("click", async () => {
      try { await navigator.clipboard.writeText(text); copy.textContent="Copied"; setTimeout(removeSelectionPill,900); }
      catch { const area=document.createElement("textarea"); area.value=text; document.body.append(area); area.select(); document.execCommand("copy"); area.remove(); copy.textContent="Copied"; setTimeout(removeSelectionPill,900); }
    });
    const send=document.createElement("button"); send.textContent="Send to ScouterBird";
    send.addEventListener("mousedown", event => event.preventDefault());
    send.addEventListener("click", () => {
      send.disabled=true; send.textContent="Sending…";
      chrome.runtime.sendMessage({type:"SB_CAPTURE_SELECTION",text,title:document.title,url:location.href}, result => {
        if (chrome.runtime.lastError || !result?.ok) { send.disabled=false; send.textContent="Try again"; return; }
        send.textContent="Sent"; setTimeout(removeSelectionPill,900);
      });
    });
    pill.append(copy,send); document.documentElement.append(pill);
    const x=Math.max(8,Math.min(window.innerWidth-110,rect.left+rect.width/2-35));
    const y=Math.max(8,rect.top+window.scrollY-42);
    pill.style.left=(x+window.scrollX)+"px"; pill.style.top=y+"px"; selectionPill=pill;
  }

  document.addEventListener("mouseup", () => setTimeout(showSelectionPill, 10), true);
  document.addEventListener("keyup", event => { if (event.key === "Shift" || event.key === "ArrowLeft" || event.key === "ArrowRight") setTimeout(showSelectionPill, 10); }, true);
  document.addEventListener("mousedown", event => { if (!event.target.closest?.("#scout-bird-selection")) removeSelectionPill(); }, true);
  document.addEventListener("keydown", event => {
    if (event.shiftKey && event.key.toLowerCase() === "h" && !event.ctrlKey && !event.altKey && !event.metaKey) {
      if (event.target?.matches?.("input,textarea,[contenteditable=true]")) return;
      event.preventDefault(); event.stopPropagation();
      if (document.querySelector("mark[data-scout-bird]")) { clearMarks(); return; }
      chrome.storage.local.get("scouterBirdLatestContext").then((stored) => {
        const goal = String(stored.scouterBirdLatestContext?.goal || "").trim() || defaultGoal();
        highlight(goal);
      }).catch(() => highlight(defaultGoal()));
    }
  }, true);

  function readPageAppearance() {
    const candidates = [document.body, document.documentElement, document.querySelector("main,[role=main]"), document.querySelector("article")];
    const center = document.elementFromPoint(Math.floor(window.innerWidth / 2), Math.floor(window.innerHeight / 2));
    let node = center;
    for (let i = 0; node && i < 4; i++, node = node.parentElement) candidates.push(node);
    for (const element of candidates) {
      if (!element) continue;
      const value = getComputedStyle(element).backgroundColor;
      const match = value.match(/rgba?\(\s*([\d.]+)[, ]+\s*([\d.]+)[, ]+\s*([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)/i);
      if (!match || (match[4] !== undefined && Number(match[4]) < 0.08)) continue;
      const [red, green, blue] = [Number(match[1]), Number(match[2]), Number(match[3])];
      const luminance = (0.2126 * red + 0.7152 * green + 0.0722 * blue) / 255;
      return luminance >= 0.48 ? "light" : "dark";
    }
    return null;
  }

  function extractReadablePageText() {
    const candidates = [...document.querySelectorAll("main,[role=main],article")];
    const primary = candidates.sort((a, b) => (b.innerText || "").length - (a.innerText || "").length)[0];
    const source = primary && (primary.innerText || "").length > 300 ? primary : document.body;
    if (!source) return "";
    const clone = source.cloneNode(true);
    clone.querySelectorAll("script,style,noscript,svg,nav,footer,aside,button,form,input,textarea,select,[contenteditable=true],[aria-hidden=true],[role=navigation]").forEach((node) => node.remove());
    const normalize = value => String(value || "").replace(/\r\n?/g, "\n").split("\n")
      .map(line => line.replace(/[ \t]+/g, " ").trim()).filter(Boolean).join("\n");
    let text = normalize(clone.innerText || clone.textContent || "");
    // AI chat clients can render message bodies inside open shadow roots.
    const shadowTexts = [];
    const visited = new Set();
    const scanShadowRoots = root => {
      if (!root || visited.has(root)) return;
      visited.add(root);
      for (const element of (root.querySelectorAll ? root.querySelectorAll("*") : [])) {
        if (element.shadowRoot) {
          const shadow = element.shadowRoot;
          const value = normalize(shadow.innerText || shadow.textContent || "");
          if (value.length > 40) shadowTexts.push(value);
          scanShadowRoots(shadow);
        }
      }
    };
    scanShadowRoots(source);
    for (const value of shadowTexts) if (!text.includes(value)) text += (text ? "\n\n" : "") + value;
    if (text.length < 300) {
      const bodyText = normalize(document.body?.innerText || "");
      if (bodyText.length > text.length) text = bodyText;
    }
    return text.slice(0, 26000);
  }

  function capture(goal, shouldHighlight) {
    const pageText=extractReadablePageText();
    const passages=shouldHighlight ? highlight(goal) : [];
    return {
      title:document.title,url:location.href,text:passages.length?passages.slice(0,24).map(item=>"["+item.score+"% "+item.color.toUpperCase()+"] "+item.text).join("\n\n"):pageText,
      pageText,passages:passages.slice(0,24).map(({text,score,color})=>({text,relevance:score,color})),appearance:readPageAppearance(),capturedAt:new Date().toISOString()
    };
  }

  chrome.runtime.onMessage.addListener((message,_sender,sendResponse) => {
    if(message?.type==="SCOUTER_GET_APPEARANCE"){sendResponse({appearance:readPageAppearance()});return true;}
    if(message?.type==="SCOUTER_CAPTURE"){try{sendResponse({context:capture(String(message.goal||""),Boolean(message.highlight))});}catch(error){sendResponse({error:String(error)});}return true;}
    if(message?.type==="SCOUTER_CLEAR_MARKS"){clearMarks();sendResponse({ok:true});return true;}
    if(message?.type==="SCOUTER_HIGHLIGHT"){try{const items=highlight(String(message.goal||""));sendResponse({ok:true,count:items.length});}catch(error){sendResponse({error:String(error)});}return true;}
  });
})();