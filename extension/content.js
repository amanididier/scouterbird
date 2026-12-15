(function(){
  if(window.__scouterBirdContentReady)return;window.__scouterBirdContentReady=true;
  const STYLE_ID="scouterbird-reading-style";
  const COLORS={green:"rgba(74,181,117,.24)",blue:"rgba(83,164,235,.23)",yellow:"rgba(242,199,83,.27)",red:"rgba(220,105,105,.17)"};
  let marked=[];
  function clean(s){return (s||"").replace(/\\s+/g," ").trim();}
  function terms(s){return [...new Set((s.toLowerCase().match(/[\\p{L}\\p{N}]{3,}/gu)||[]))].filter(x=>!["the","and","for","with","that","this","from","into","about","your","what","when","where","which","have","will","would","could","should","there","their"].includes(x));}
  function installStyle(){if(document.getElementById(STYLE_ID))return;const style=document.createElement("style");style.id=STYLE_ID;style.textContent=`
    mark[data-scout-bird]{color:inherit;border-radius:2px;padding:0 .02em;-webkit-box-decoration-break:clone;box-decoration-break:clone}
    #scout-bird-rail{position:fixed;z-index:2147483646;right:12px;top:32%;display:flex;flex-direction:column;gap:7px;padding:9px 7px;background:rgba(255,255,255,.94);border:1px solid rgba(0,0,0,.1);border-radius:14px;box-shadow:0 5px 22px rgba(0,0,0,.13);backdrop-filter:blur(12px);font:12px system-ui;color:#222}
    #scout-bird-rail button{border:0;background:transparent;cursor:pointer;padding:3px;border-radius:6px;color:inherit}
    #scout-bird-rail button:hover{background:#edf4fb}#scout-bird-rail .scout-dot{display:inline-block;width:9px;height:9px;border-radius:50%;margin-right:5px}
    #scout-bird-selection{position:absolute;z-index:2147483647;display:flex;gap:3px;padding:5px;background:#171717;color:#fff;border-radius:9px;box-shadow:0 4px 18px #0003;font:12px system-ui}
    #scout-bird-selection button{border:0;background:transparent;color:#fff;padding:6px 8px;border-radius:6px;cursor:pointer}
    #scout-bird-selection button:hover{background:#ffffff25}`;
    document.documentElement.append(style);}
  function clearMarks(){document.querySelectorAll("mark[data-scout-bird]").forEach(m=>{const p=m.parentNode;if(!p)return;p.replaceChild(document.createTextNode(m.textContent||""),m);p.normalize();});document.getElementById("scout-bird-rail")?.remove();marked=[];}
  function relevance(text,query){const q=terms(query);if(!q.length)return 0;const t=clean(text).toLowerCase();const found=q.filter(w=>t.includes(w));const coverage=found.length/q.length;const density=Math.min(1,found.length/Math.max(1,Math.sqrt(t.length/35)));return Math.round(Math.min(1,coverage*.82+density*.18)*100);}
  function colorFor(score){return score>=80?"green":score>=66?"blue":score>=50?"yellow":"red";}
  function markParagraph(el,color){const walker=document.createTreeWalker(el,NodeFilter.SHOW_TEXT,{acceptNode(n){return n.nodeValue?.trim()?NodeFilter.FILTER_ACCEPT:NodeFilter.FILTER_REJECT;}});const nodes=[];while(walker.nextNode())nodes.push(walker.currentNode);for(const n of nodes){const mark=document.createElement("mark");mark.dataset.scoutBird="1";mark.style.backgroundColor=COLORS[color];n.parentNode?.replaceChild(mark,n);mark.appendChild(n);}}
  function showRail(items){
    document.getElementById("scout-bird-rail")?.remove();
    const rail=document.createElement("div");rail.id="scout-bird-rail";
    const title=document.createElement("strong");title.textContent="ScouterBird";title.style.cursor="move";rail.append(title);
    let drag=null;
    title.addEventListener("pointerdown",(event)=>{event.preventDefault();const box=rail.getBoundingClientRect();drag={x:event.clientX,y:event.clientY,left:box.left,top:box.top};title.setPointerCapture(event.pointerId);});
    title.addEventListener("pointermove",(event)=>{if(!drag)return;rail.style.right="auto";rail.style.left=Math.max(4,drag.left+event.clientX-drag.x)+"px";rail.style.top=Math.max(4,drag.top+event.clientY-drag.y)+"px";});
    title.addEventListener("pointerup",()=>{drag=null;});
    const summary=document.createElement("span");summary.style.cssText="padding:0 5px;color:#666";summary.textContent=items.length+" passages";rail.append(summary);
    [["green","#39a66a"],["blue","#4b9ee8"],["yellow","#e4b642"],["red","#d96f6f"]].forEach(([name,color])=>{
      const count=items.filter(x=>x.color===name).length;if(!count)return;
      const row=document.createElement("span");row.style.cssText="padding:0 5px;color:#555";
      const dot=document.createElement("i");dot.className="scout-dot";dot.style.background=color;
      row.append(dot,document.createTextNode(count+" "+name));rail.append(row);
    });
    let index=0;let timer=null;
    const go=(i)=>{if(!items.length)return;index=(i+items.length)%items.length;items[index].element.scrollIntoView({behavior:"smooth",block:"center"});};
    const nav=document.createElement("div");nav.style.cssText="display:flex;gap:3px";
    const prev=document.createElement("button");prev.textContent="↑";prev.title="Previous passage";prev.onclick=()=>go(index-1);
    const next=document.createElement("button");next.textContent="↓";next.title="Next passage";next.onclick=()=>go(index+1);
    const play=document.createElement("button");play.textContent="Play";play.title="Auto-navigate passages";
    play.onclick=()=>{if(timer){clearInterval(timer);timer=null;play.textContent="Play";}else{go(index);timer=setInterval(()=>go(index+1),4500);play.textContent="Stop";}};
    nav.append(prev,next,play);rail.append(nav);
    items.slice(0,3).forEach((item,i)=>{const b=document.createElement("button");const dot=document.createElement("i");dot.className="scout-dot";dot.style.background=({"green":"#39a66a","blue":"#4b9ee8","yellow":"#e4b642","red":"#d96f6f"})[item.color];b.append(dot,document.createTextNode((i+1)+". "+item.text.slice(0,26)));b.title=item.text.slice(0,180);b.addEventListener("click",()=>go(i));rail.append(b);});
    if(items.length>3){const more=document.createElement("span");more.style.cssText="padding:0 5px;color:#777";more.textContent="+"+(items.length-3)+" more · use arrows";rail.append(more);}
    const close=document.createElement("button");close.textContent="Clear highlights";close.addEventListener("click",()=>{if(timer)clearInterval(timer);clearMarks();});rail.append(close);
    document.documentElement.append(rail);
  }
  function scan(goal){
    clearMarks();installStyle();
    const candidates=[...document.querySelectorAll("p,li,blockquote,h1,h2,h3,h4,td,figcaption")].filter(el=>{
      const r=el.getBoundingClientRect();const t=clean(el.innerText);
      return t.length>55&&t.length<1800&&r.width>0&&r.height>0&&!el.closest("nav,footer,header,aside,[role=navigation]");
    });
    const scored=candidates.map(el=>({element:el,text:clean(el.innerText),score:relevance(el.innerText,goal)})).sort((a,b)=>b.score-a.score).slice(0,50);
    scored.forEach(x=>{x.color=colorFor(x.score);if(x.score>0)markParagraph(x.element,x.color);});
    marked=scored;
    const visible=scored.filter(x=>x.score>0);
    showRail(visible);
    const context={
      title:document.title,url:location.href,
      text:visible.slice(0,24).map(x=>'['+x.score+'% '+x.color.toUpperCase()+'] '+x.text).join("\n\n"),
      passages:scored.slice(0,24).map(x=>({text:x.text,relevance:x.score,color:x.color})),
      pageText:clean(document.body.innerText).slice(0,26000)
    };
    return context;
  }
  chrome.runtime.onMessage.addListener((msg,_sender,sendResponse)=>{
    if(msg?.type==="SCOUTER_SCAN"){try{sendResponse({context:scan(msg.goal)});}catch(e){sendResponse({error:String(e)});}return true;}
    if(msg?.type==="SCOUTER_APPLY_SCORES"){
      try{
        for(const score of (msg.scores||[])){
          const item=marked.find(x=>x.text===score.text);if(!item)continue;
          item.score=Math.max(0,Math.min(100,Number(score.relevance)||0));item.color=colorFor(item.score);item.reason=score.reason||"";
          const existing=item.element.querySelectorAll('mark[data-scout-bird]');
          if(item.score>0&&existing.length){existing.forEach(m=>{m.style.backgroundColor=COLORS[item.color];});}
          else if(item.score>0){markParagraph(item.element,item.color);}
          else{existing.forEach(m=>{const parent=m.parentNode;if(parent){parent.replaceChild(document.createTextNode(m.textContent||""),m);parent.normalize();}});}
        }
        const visible=marked.filter(x=>x.score>0);showRail(visible);
        sendResponse({context:{title:document.title,url:location.href,text:visible.map(x=>'['+x.score+'% '+x.color.toUpperCase()+'] '+x.text).join("\n\n"),passages:visible.map(x=>({text:x.text,relevance:x.score,color:x.color,reason:x.reason||""})),pageText:clean(document.body.innerText).slice(0,26000)}});
      }catch(e){sendResponse({error:String(e)});}
      return true;
    }
  });
  let toolbar=null;document.addEventListener("mouseup",()=>{setTimeout(()=>{const sel=window.getSelection();const text=clean(sel?.toString()||"");if(text.length<12){toolbar?.remove();toolbar=null;return;}installStyle();toolbar?.remove();const range=sel.getRangeAt(0).getBoundingClientRect();toolbar=document.createElement("div");toolbar.id="scout-bird-selection";toolbar.style.left=Math.max(8,range.left+window.scrollX)+"px";toolbar.style.top=Math.max(8,range.bottom+window.scrollY+8)+"px";["Copy","Notes","Ask ScouterBird"].forEach(label=>{const b=document.createElement("button");b.textContent=label;b.addEventListener("click",async()=>{if(label==="Copy")await navigator.clipboard.writeText(text);if(label==="Notes"){const notes=(await chrome.storage.local.get("scoutNotes")).scoutNotes||[];notes.unshift({text,url:location.href,title:document.title,createdAt:new Date().toISOString()});await chrome.storage.local.set({scoutNotes:notes});b.textContent="Saved";return;}if(label==="Ask ScouterBird"){try{const port=chrome.runtime.connectNative("app.scouterbird.bridge");port.postMessage({type:"browser-context",payload:{goal:"Help me understand and use this selected passage.",tabs:[{title:document.title,url:location.href,text,selection:text}],source:"selection-toolbar",createdAt:new Date().toISOString()}});}catch(e){}}toolbar?.remove();toolbar=null;});toolbar.append(b);});document.documentElement.append(toolbar);},30);});
})();