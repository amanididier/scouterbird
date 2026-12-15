const TAB_KEY="scouterBirdOpenTabs";
const CONTEXT_KEY="scouterBirdLatestContext";
const OUTBOX_KEY="scouterBirdBridgeOutbox";
const MAX_PAGE_TEXT=26000;
const MAX_OUTBOX=500;
const NATIVE_HOST="app.scouterbird.browser";
let nativePort=null;
const pendingNative=new Map();

// Durable state belongs in chrome.storage.local because MV3 workers can stop
// between any two events. These locks only prevent races within one live worker.
let queueMutation=Promise.resolve();
let flushInProgress=null;
const readableTab=tab=>Boolean(tab?.id&&/^https?:\/\//i.test(tab.url||""));

function mutateOutbox(mutator){
  const operation=queueMutation.then(async()=>{
    const stored=await chrome.storage.local.get(OUTBOX_KEY);
    const current=Array.isArray(stored[OUTBOX_KEY])?stored[OUTBOX_KEY]:[];
    const next=await mutator(current);
    await chrome.storage.local.set({[OUTBOX_KEY]:next.slice(-MAX_OUTBOX)});
    return next;
  });
  queueMutation=operation.catch(()=>{});
  return operation;
}

function connectNativeHost(){
  if(nativePort)return nativePort;
  const port=chrome.runtime.connectNative(NATIVE_HOST);
  nativePort=port;
  port.onMessage.addListener(message=>{
    const pending=pendingNative.get(message?.id);
    if(!pending)return;
    clearTimeout(pending.timeout);
    pendingNative.delete(message.id);
    if(message.ok&&message.acknowledged===true)pending.resolve(message);
    else pending.reject(new Error(message.error||"Desktop did not acknowledge the browser event"));
  });
  port.onDisconnect.addListener(()=>{
    const reason=chrome.runtime.lastError?.message||"ScouterBird native messaging host disconnected";
    nativePort=null;
    for(const [id,pending] of pendingNative){
      clearTimeout(pending.timeout);
      pending.reject(new Error(reason));
      pendingNative.delete(id);
    }
  });
  return port;
}

function bridgePost(path,payload){
  return new Promise((resolve,reject)=>{
    const id=crypto.randomUUID();
    let port;
    try{port=connectNativeHost();}catch(error){reject(error);return;}
    const timeout=setTimeout(()=>{
      pendingNative.delete(id);
      reject(new Error("Timed out waiting for ScouterBird desktop acknowledgement"));
    },12000);
    pendingNative.set(id,{resolve,reject,timeout});
    try{port.postMessage({type:"bridge_request",id,path,payload});}
    catch(error){clearTimeout(timeout);pendingNative.delete(id);reject(error);}
  });
}

async function enqueue(payload){
  const id=crypto.randomUUID(),now=Date.now();
  await mutateOutbox(outbox=>[...outbox,{id,payload,createdAt:now,attempts:0,nextAttemptAt:now}]);
  void flushOutbox();
  return id;
}

async function flushOutbox(){
  if(flushInProgress)return flushInProgress;
  flushInProgress=(async()=>{
    const stored=await chrome.storage.local.get(OUTBOX_KEY);
    const snapshot=Array.isArray(stored[OUTBOX_KEY])?stored[OUTBOX_KEY]:[];
    if(!snapshot.length)return;
    const now=Date.now(),acknowledged=new Set(),updates=new Map();
    for(const item of snapshot){
      if((item.nextAttemptAt||0)>now)continue;
      try{
        const path=item.payload.kind==="tabs"?"/browser-tabs":"/browser-context";
        await bridgePost(path,{...item.payload.data,eventId:item.id});
        acknowledged.add(item.id);
      }catch(error){
        const attempts=(item.attempts||0)+1;
        const delay=Math.min(5*60*1000,1000*Math.pow(2,Math.min(attempts,8)));
        updates.set(item.id,{...item,attempts,nextAttemptAt:Date.now()+delay,lastError:String(error).slice(0,300)});
      }
    }
    // Merge by stable ID so events enqueued while requests were in flight are
    // never overwritten by an older snapshot. Only positively acknowledged IDs
    // are removed; failures remain durable for the next alarm/startup.
    await mutateOutbox(current=>current
      .filter(item=>!acknowledged.has(item.id))
      .map(item=>updates.get(item.id)||item));
  })().finally(()=>{flushInProgress=null;});
  return flushInProgress;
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

async function recover(){
  await syncOpenTabs();
  await flushOutbox();
}
chrome.runtime.onInstalled.addListener(async()=>{
  try{await chrome.contextMenus.create({id:"scouterbird-send-selection",title:"Send selection to ScouterBird",contexts:["selection"]});}catch{}
  chrome.alarms.create("scouterbird-recovery",{periodInMinutes:1});
  await recover();
});
chrome.runtime.onStartup.addListener(async()=>{
  chrome.alarms.create("scouterbird-recovery",{periodInMinutes:1});
  await recover();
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
  if(message?.type==="SB_GET_TABS"){syncOpenTabs().then(tabs=>sendResponse({tabs})).catch(error=>sendResponse({error:String(error)}));return true;}
  if(message?.type==="SB_SCAN_TABS"){scanTabs(message.tabIds,String(message.goal||"")).then(sendResponse).catch(error=>sendResponse({error:String(error)}));return true;}
  if(message?.type==="SB_GET_LATEST_CONTEXT"){chrome.storage.local.get(CONTEXT_KEY).then(result=>sendResponse({payload:result[CONTEXT_KEY]||null}));return true;}
  if(message?.type==="SB_RETRY_BRIDGE"){flushOutbox().then(()=>sendResponse({ok:true})).catch(error=>sendResponse({ok:false,error:String(error)}));return true;}
});

chrome.contextMenus.onClicked.addListener(async(info,tab)=>{
  if(info.menuItemId!=="scouterbird-send-selection"||!tab?.id||!info.selectionText)return;
  const payload={goal:"Selected passage from browser",tabs:[{title:tab.title||"",url:tab.url||"",text:info.selectionText,selection:info.selectionText,active:true}],source:"context-menu",createdAt:new Date().toISOString()};
  await chrome.storage.local.set({[CONTEXT_KEY]:payload});
  await enqueue({kind:"context",data:payload});
});