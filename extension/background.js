const TAB_KEY="scouterBirdOpenTabs";
const CONTEXT_KEY="scouterBirdLatestContext";
const OUTBOX_KEY="scouterBirdBridgeOutbox";
const MAX_PAGE_TEXT=26000;
const BRIDGE="http://127.0.0.1:17381";
const readableTab=tab=>Boolean(tab?.id&&/^https?:\/\//i.test(tab.url||""));

async function bridgePost(path,payload){
  const controller=new AbortController(), timeout=setTimeout(()=>controller.abort(),8000);
  try{
    const response=await fetch(BRIDGE+path,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(payload),signal:controller.signal});
    if(!response.ok)throw new Error("Bridge returned HTTP "+response.status);
    const result=await response.json();
    if(!result.ok)throw new Error(result.error||"Bridge did not acknowledge the event");
    return result;
  }finally{clearTimeout(timeout);}
}

async function enqueue(payload){
  const stored=await chrome.storage.local.get(OUTBOX_KEY),outbox=stored[OUTBOX_KEY]||[];
  const item={id:crypto.randomUUID(),payload,createdAt:Date.now(),attempts:0};
  outbox.push(item);
  await chrome.storage.local.set({[OUTBOX_KEY]:outbox.slice(-100)});
  void flushOutbox();
  return item.id;
}

async function flushOutbox(){
  const stored=await chrome.storage.local.get(OUTBOX_KEY),outbox=stored[OUTBOX_KEY]||[];
  if(!outbox.length)return;
  const remaining=[];
  for(const item of outbox){
    try{await bridgePost(item.payload.kind==="tabs"?"/browser-tabs":"/browser-context",item.payload.data);}
    catch(error){remaining.push({...item,attempts:(item.attempts||0)+1,lastError:String(error)});}
  }
  await chrome.storage.local.set({[OUTBOX_KEY]:remaining});
}

async function syncOpenTabs(){
  const tabs=await chrome.tabs.query({});
  const snapshot=tabs.filter(readableTab).map(tab=>({id:tab.id,windowId:tab.windowId,title:tab.title||tab.url||"Untitled tab",url:tab.url,favIconUrl:tab.favIconUrl||"",active:Boolean(tab.active),pinned:Boolean(tab.pinned),lastAccessed:tab.lastAccessed||0}));
  const previous=await chrome.storage.local.get(TAB_KEY);
  if(JSON.stringify(previous[TAB_KEY]||[])!==JSON.stringify(snapshot)){
    await chrome.storage.local.set({[TAB_KEY]:snapshot});
    await enqueue({kind:"tabs",data:{tabs:snapshot,updatedAt:new Date().toISOString()}});
  }
  return snapshot;
}

chrome.runtime.onInstalled.addListener(async()=>{
  try{await chrome.contextMenus.create({id:"scouterbird-send-selection",title:"Send selection to ScouterBird",contexts:["selection"]});}catch{}
  chrome.alarms.create("scouterbird-recovery",{periodInMinutes:1});
  await syncOpenTabs(); await flushOutbox();
});
chrome.runtime.onStartup.addListener(async()=>{
  chrome.alarms.create("scouterbird-recovery",{periodInMinutes:1});
  await syncOpenTabs(); await flushOutbox();
});
chrome.alarms.onAlarm.addListener(alarm=>{if(alarm.name==="scouterbird-recovery"){void syncOpenTabs();void flushOutbox();}});
chrome.tabs.onCreated.addListener(()=>void syncOpenTabs());
chrome.tabs.onRemoved.addListener(()=>void syncOpenTabs());
chrome.tabs.onReplaced.addListener(()=>void syncOpenTabs());
chrome.tabs.onActivated.addListener(()=>void syncOpenTabs());
chrome.tabs.onUpdated.addListener((_id,change)=>{if(change.status==="complete"||change.title||change.url)void syncOpenTabs();});
chrome.windows.onFocusChanged.addListener(()=>void syncOpenTabs());

async function captureTab(tab,goal,highlight=false){
  if(!readableTab(tab))return{skipped:true,title:tab?.title||"Restricted browser page",url:tab?.url||""};
  const origin=new URL(tab.url).origin+"/*";
  const granted=await chrome.permissions.contains({origins:[origin]});
  if(!granted)return{skipped:true,permissionRequired:origin,title:tab.title,url:tab.url};
  await chrome.scripting.executeScript({target:{tabId:tab.id},files:["content.js"]});
  const response=await chrome.tabs.sendMessage(tab.id,{type:"SCOUTER_CAPTURE",goal,highlight});
  if(!response?.context)throw new Error(response?.error||"The page did not return readable content.");
  return{...response.context,text:String(response.context.text||"").slice(0,MAX_PAGE_TEXT),active:Boolean(tab.active),tabId:tab.id};
}

async function scanTabs(tabIds,goal){
  const allTabs=await chrome.tabs.query({}),requested=new Set((tabIds||[]).map(Number));
  const targets=allTabs.filter(tab=>requested.has(tab.id)&&readableTab(tab)).slice(0,40),captured=[],skipped=[];
  for(const tab of targets){try{const result=await captureTab(tab,String(goal||""),Boolean(goal));if(result.skipped)skipped.push(result);else captured.push(result);}
    catch(error){skipped.push({title:tab.title,url:tab.url,error:String(error)});}}
  const payload={goal:String(goal||""),tabs:captured,skipped,source:"scouterbird-browser-extension",createdAt:new Date().toISOString()};
  await chrome.storage.local.set({[CONTEXT_KEY]:payload});
  if(captured.length)await enqueue({kind:"context",data:payload});
  return{captured,skipped,payload,queued:captured.length>0};
}

chrome.runtime.onMessage.addListener((message,_sender,sendResponse)=>{
  if(message?.type==="SB_CAPTURE_SELECTION"){
    const text=String(message.text||"").trim().slice(0,20000);
    if(!text){sendResponse({ok:false,error:"No selected text"});return false;}
    const payload={goal:"Selected passage from browser",tabs:[{title:String(message.title||"").slice(0,500),url:String(message.url||"").slice(0,2000),text,selection:text,active:true}],source:"selection-pill",createdAt:new Date().toISOString()};
    chrome.storage.local.set({[CONTEXT_KEY]:payload}).then(()=>enqueue({kind:"context",data:payload})).then(id=>sendResponse({ok:true,id})).catch(error=>sendResponse({ok:false,error:String(error)}));
    return true;
  }
  if(message?.type==="SB_GET_TABS"){syncOpenTabs().then(tabs=>sendResponse({tabs})).catch(error=>sendResponse({error:String(error)}));return true;}
  if(message?.type==="SB_SCAN_TABS"){scanTabs(message.tabIds,String(message.goal||"")).then(sendResponse).catch(error=>sendResponse({error:String(error)}));return true;}
  if(message?.type==="SB_GET_LATEST_CONTEXT"){chrome.storage.local.get(CONTEXT_KEY).then(result=>sendResponse({payload:result[CONTEXT_KEY]||null}));return true;}
  if(message?.type==="SB_RETRY_BRIDGE"){flushOutbox().then(()=>sendResponse({ok:true}));return true;}
});

chrome.contextMenus.onClicked.addListener(async(info,tab)=>{
  if(info.menuItemId!=="scouterbird-send-selection"||!tab?.id||!info.selectionText)return;
  const payload={goal:"Selected passage from browser",tabs:[{title:tab.title||"",url:tab.url||"",text:info.selectionText,selection:info.selectionText,active:true}],source:"context-menu",createdAt:new Date().toISOString()};
  await chrome.storage.local.set({[CONTEXT_KEY]:payload});
  await enqueue({kind:"context",data:payload});
});