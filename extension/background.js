const TAB_KEY="scouterBirdOpenTabs";
const CONTEXT_KEY="scouterBirdLatestContext";
const OUTBOX_KEY="scouterBirdBridgeOutbox";
const COMMAND_RESULTS_KEY="scouterBirdPendingCommandResults";
const DESKTOP_SESSION_KEY="scouterBirdDesktopSessionId";
const CLIENT_ID_KEY="scouterBirdBrowserClientId";
const MAX_COMMAND_RESULTS=100;
const MAX_PAGE_TEXT=26000;
const MAX_OUTBOX=500;
const BRIDGE_URL="http://127.0.0.1:17381";
const BRIDGE_TOKEN_KEY="scouterBirdBridgeToken";
let bridgeTokenPromise=null;
let commandPollTimer=null;
let commandPollInFlight=false;
let commandResultsMutation=Promise.resolve();
let commandClientId=null;
let queueMutation=Promise.resolve();
let flushInProgress=null;
const readableTab=tab=>Boolean(tab?.id&&/^https?:\/\//i.test(tab.url||""));
async function ensureCommandClientId(){
  if(commandClientId)return commandClientId;
  const stored=await chrome.storage.local.get(CLIENT_ID_KEY);
  commandClientId=stored[CLIENT_ID_KEY];
  if(typeof commandClientId!=="string"||!commandClientId){
    commandClientId=crypto.randomUUID();
    await chrome.storage.local.set({[CLIENT_ID_KEY]:commandClientId});
  }
  return commandClientId;
}
function mutateOutbox(mutator){
  const operation=queueMutation.then(async()=>{
    const stored=await chrome.storage.local.get(OUTBOX_KEY);
    const current=Array.isArray(stored[OUTBOX_KEY])?stored[OUTBOX_KEY]:[];
    const next=await mutator(current);
    if(next.length>MAX_OUTBOX)throw new Error("ScouterBird browser delivery queue is full. Reconnect the desktop before creating more browser events.");
    await chrome.storage.local.set({[OUTBOX_KEY]:next});
    return next;
  });
  queueMutation=operation.catch(()=>{});
  return operation;
}

async function ensureBridgeToken(force=false){
  if(!force){
    const stored=await chrome.storage.local.get(BRIDGE_TOKEN_KEY);
    if(typeof stored[BRIDGE_TOKEN_KEY]==="string"&&stored[BRIDGE_TOKEN_KEY].length>=64)return stored[BRIDGE_TOKEN_KEY];
  }
  if(bridgeTokenPromise)return bridgeTokenPromise;
  bridgeTokenPromise=(async()=>{
    const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),5000);
    try{
      const response=await fetch(`${BRIDGE_URL}/browser-pair`,{
        method:"POST",
        headers:{"Content-Type":"application/json"},
        body:"{}",
        signal:controller.signal
      });
      const data=await response.json().catch(()=>null);
      if(!response.ok||typeof data?.token!=="string"||data.token.length<64){
        throw new Error(data?.error||`Desktop pairing failed (HTTP ${response.status})`);
      }
      await chrome.storage.local.set({[BRIDGE_TOKEN_KEY]:data.token});
      return data.token;
    }catch(error){
      if(error?.name==="AbortError")throw new Error("Timed out while pairing with ScouterBird desktop on 127.0.0.1:17381");
      if(error instanceof TypeError)throw new Error("Cannot reach ScouterBird desktop at 127.0.0.1:17381. Check that the desktop app is running and its local bridge started.");
      throw error;
    }finally{clearTimeout(timeout);bridgeTokenPromise=null;}
  })();
  return bridgeTokenPromise;
}

function startCommandPolling(){
  if(!commandPollTimer)commandPollTimer=setInterval(()=>void pollDesktopCommands(),1500);
}

async function bridgePost(path,payload,_allowUnacknowledged=false){
  startCommandPolling();
  let token=await ensureBridgeToken();
  for(let attempt=0;attempt<2;attempt++){
    const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),7000);
    try{
      const response=await fetch(`${BRIDGE_URL}${path}`,{
        method:"POST",
        headers:{"Content-Type":"application/json","Authorization":`Bearer ${token}`},
        body:JSON.stringify(payload),
        signal:controller.signal
      });
      const data=await response.json().catch(()=>null);
      if(response.status===401&&attempt===0){
        await chrome.storage.local.remove(BRIDGE_TOKEN_KEY);
        token=await ensureBridgeToken(true);
        continue;
      }
      if(!response.ok||data?.ok===false)throw new Error(data?.error||`Desktop bridge rejected ${path} (HTTP ${response.status})`);
      return data;
    }catch(error){
      if(error?.name==="AbortError")throw new Error(`Timed out waiting for ScouterBird desktop at ${path}`);
      if(error instanceof TypeError)throw new Error("Cannot reach ScouterBird desktop at 127.0.0.1:17381. Check that the desktop app is running and its local bridge started.");
      throw error;
    }finally{clearTimeout(timeout);}
  }
  throw new Error("ScouterBird desktop pairing was rejected");
}

async function executeDesktopCommand(command){
  const action=String(command?.action||""),selectedId=Number(command?.tabId);
  if(action==="list_tabs"){
    const tabs=await chrome.tabs.query({});
    const clientId=await ensureCommandClientId();
    return{tabs:tabs.filter(readableTab).map(tab=>({id:tab.id,windowId:tab.windowId,title:tab.title||tab.url||"Untitled tab",url:tab.url,favIconUrl:tab.favIconUrl||"",active:Boolean(tab.active),pinned:Boolean(tab.pinned)})),clientId};
  }
  if(action==="scan_tabs"){
    const available=await chrome.tabs.query({});
    const tabIds=Array.isArray(command.tabIds)?command.tabIds:available.filter(readableTab).map(tab=>tab.id);
    const result=await scanTabs(tabIds,String(command.goal||""),false,Boolean(command.fullPageContext));
    return{capturedCount:result.captured.length,skippedCount:result.skipped.length,skipped:result.skipped.map(({title,url,error,permissionRequired})=>({title,url,error,permissionRequired})),contexts:result.captured.map(({title,url,text,active,tabId})=>({title,url,text,active,tabId})),queued:result.queued};
  }
  let tab=null;
  if(action==="get_active_tab"||action==="capture_active_tab"||action==="highlight_active_tab"){
    tab=(await chrome.tabs.query({active:true,lastFocusedWindow:true}))[0]||null;
  }else if(action==="get_selected_tab"||action==="capture_selected_tab"||action==="highlight_selected_tab"){
    if(Number.isFinite(selectedId))tab=await chrome.tabs.get(selectedId).catch(()=>null);
  }
  if(!tab||!readableTab(tab))return{error:"The requested browser tab is unavailable or is a restricted browser page."};
  if(action==="get_active_tab"||action==="get_selected_tab"){
    return{tab:{id:tab.id,windowId:tab.windowId,title:tab.title||tab.url||"Untitled tab",url:tab.url,favIconUrl:tab.favIconUrl||"",active:Boolean(tab.active),pinned:Boolean(tab.pinned)}};
  }
  if(action==="capture_active_tab"||action==="capture_selected_tab"||action==="highlight_active_tab"||action==="highlight_selected_tab"){
    const shouldHighlight=action.startsWith("highlight_");
    const context=await captureTab(tab,String(command.goal||"Page requested from ScouterBird desktop"),shouldHighlight,Boolean(command.fullPageContext));
    if(context.skipped)return{error:context.permissionRequired?"Site permission is required before ScouterBird can read this page.":"This page cannot be captured.",permissionRequired:context.permissionRequired||null,tab:{id:tab.id,title:tab.title,url:tab.url}};
    if(shouldHighlight&&!context.passages?.length)return{error:"ScouterBird could not find matching passages on this page. Try a more specific request.",tab:{id:tab.id,title:tab.title,url:tab.url},highlighted:0};
    await chrome.storage.local.set({[CONTEXT_KEY]:{goal:String(command.goal||""),tabs:[context],source:"desktop-request",createdAt:new Date().toISOString()}});
    return shouldHighlight?{highlighted:context.passages.length,title:context.title,url:context.url}:{context};
  }
  return{error:"Unsupported browser command."};
}
async function mutateCommandResults(mutator){
  const operation=commandResultsMutation.then(async()=>{
    const stored=await chrome.storage.local.get(COMMAND_RESULTS_KEY);
    const current=Array.isArray(stored[COMMAND_RESULTS_KEY])?stored[COMMAND_RESULTS_KEY]:[];
    const next=await mutator(current);
    await chrome.storage.local.set({[COMMAND_RESULTS_KEY]:next});
    return next;
  });
  commandResultsMutation=operation.catch(()=>{});
  return operation;
}

async function saveCommandResult(commandId,result){
  await mutateCommandResults(current=>{
    if(current.some(item=>item.commandId===commandId))return current;
    if(current.length>=MAX_COMMAND_RESULTS)throw new Error("Pending browser command results are full; reconnect ScouterBird desktop to deliver them.");
    return [...current,{commandId,result,createdAt:Date.now()}];
  });
}

async function flushCommandResults(){
  const stored=await chrome.storage.local.get(COMMAND_RESULTS_KEY);
  const pending=Array.isArray(stored[COMMAND_RESULTS_KEY])?stored[COMMAND_RESULTS_KEY]:[];
  for(const item of pending){
    try{
      const ack=await bridgePost("/browser-command-result",{commandId:item.commandId,clientId:commandClientId,result:item.result});
      if(ack?.acknowledged!==true)break;
      await mutateCommandResults(current=>current.filter(value=>value.commandId!==item.commandId));
    }catch(error){break;}
  }
}

async function pollDesktopCommands(){
  if(commandPollInFlight)return;
  commandPollInFlight=true;
  try{
    await ensureCommandClientId();
    await flushCommandResults();
    const response=await bridgePost("/browser-command-poll",{clientId:commandClientId},true);
    const desktopSessionId=response?.sessionId;
    if(typeof desktopSessionId==="string"&&desktopSessionId){
      const session=await chrome.storage.local.get(DESKTOP_SESSION_KEY);
      if(session[DESKTOP_SESSION_KEY]!==desktopSessionId){
        await chrome.storage.local.set({[DESKTOP_SESSION_KEY]:desktopSessionId});
        await syncOpenTabs(true);
      }
    }
    const command=response?.command;
    if(!command?.id)return;
    const stored=await chrome.storage.local.get(COMMAND_RESULTS_KEY);
    const pending=Array.isArray(stored[COMMAND_RESULTS_KEY])?stored[COMMAND_RESULTS_KEY]:[];
    const resultRecord=pending.find(item=>item.commandId===command.id);
    if(!resultRecord){
      let result;
      try{result=await executeDesktopCommand(command);}
      catch(error){result={error:String(error)};}
      await saveCommandResult(command.id,result);
    }
    await flushCommandResults();
  }catch(error){
    // A temporarily closed desktop app is not fatal; the next poll retries.
  }finally{commandPollInFlight=false;}
}

async function enqueue(payload){
  const id=crypto.randomUUID(),now=Date.now();
  await mutateOutbox(outbox=>[...outbox,{id,payload,createdAt:now,attempts:0,nextAttemptAt:now}]);
  // Keep ordinary recovery and tab-sync events non-blocking. A desktop may
  // be temporarily unavailable; the durable outbox and alarm retry them.
  void flushOutbox().then(()=>{
    if(flushInProgress===null)void flushOutbox();
  }).catch(()=>{});
  return id;
}

async function enqueueAndWait(payload,timeoutMs=12000){
  const id=await enqueue(payload),deadline=Date.now()+timeoutMs;
  while(Date.now()<deadline){
    const stored=await chrome.storage.local.get(OUTBOX_KEY);
    const pending=Array.isArray(stored[OUTBOX_KEY])?stored[OUTBOX_KEY].find(item=>item.id===id):null;
    if(!pending)return id;
    await flushOutbox().catch(()=>{});
    await new Promise(resolve=>setTimeout(resolve,100));
  }
  const stored=await chrome.storage.local.get(OUTBOX_KEY);
  const pending=Array.isArray(stored[OUTBOX_KEY])?stored[OUTBOX_KEY].find(item=>item.id===id):null;
  throw new Error(pending?.lastError||"ScouterBird could not deliver this browser event to the desktop yet. It remains queued for retry.");
}

async function flushOutbox(){
  if(flushInProgress)return flushInProgress;
  flushInProgress=(async()=>{
    // Drain newly enqueued events too. A selection can be queued while an
    // earlier tab snapshot is awaiting acknowledgement; a one-shot snapshot
    // flush would otherwise leave that selection waiting for a later alarm.
    while(true){
      const stored=await chrome.storage.local.get(OUTBOX_KEY);
      const snapshot=Array.isArray(stored[OUTBOX_KEY])?stored[OUTBOX_KEY]:[];
      if(!snapshot.length)return;
      const now=Date.now(),acknowledged=new Set(),updates=new Map();
      let failed=false;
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
          // A failed bridge connection affects every later event too. Stop here
          // instead of waiting up to 12 seconds for each queued browser event.
          failed=true;
          break;
        }
      }
      // Merge by stable ID so events enqueued while requests were in flight are
      // never overwritten by an older snapshot. Only positively acknowledged IDs
      // are removed; failures remain durable for the next alarm/startup.
      await mutateOutbox(current=>current
        .filter(item=>!acknowledged.has(item.id))
        .map(item=>updates.get(item.id)||item));
      if(failed||acknowledged.size===0)return;
    }
  })().finally(()=>{flushInProgress=null;});
  return flushInProgress;
}

async function readTabAppearance(tab){
  if(!readableTab(tab))return null;
  const origin=new URL(tab.url).origin+"/*";
  if(!await chrome.permissions.contains({origins:[origin]}))return null;
  try{
    await chrome.scripting.executeScript({target:{tabId:tab.id},files:["content.js"]});
    const result=await chrome.tabs.sendMessage(tab.id,{type:"SCOUTER_GET_APPEARANCE"});
    return result?.appearance==="light"||result?.appearance==="dark"?result.appearance:null;
  }catch{return null;}
}

async function syncOpenTabs(forcePublish=false){
  await ensureCommandClientId();
  const tabs=await chrome.tabs.query({});
  const activeTab=(await chrome.tabs.query({active:true,lastFocusedWindow:true}))[0]||null;
  const appearance=activeTab?await readTabAppearance(activeTab):null;
  const snapshot=tabs.filter(readableTab).map(tab=>({id:tab.id,windowId:tab.windowId,title:tab.title||tab.url||"Untitled tab",url:tab.url,favIconUrl:tab.favIconUrl||"",active:Boolean(tab.active),pinned:Boolean(tab.pinned),lastAccessed:tab.lastAccessed||0,...(tab.id===activeTab?.id&&appearance?{appearance}:{})}));
  const previous=await chrome.storage.local.get(TAB_KEY);
  if(forcePublish||JSON.stringify(previous[TAB_KEY]||[])!==JSON.stringify(snapshot)){
    await enqueue({kind:"tabs",data:{tabs:snapshot,clientId:commandClientId,updatedAt:new Date().toISOString()}});
    await chrome.storage.local.set({[TAB_KEY]:snapshot});
  }
  return snapshot;
}

async function recover(){
  startCommandPolling();
  await ensureBridgeToken();
  await ensureCommandClientId();
  await syncOpenTabs(true);
  await flushOutbox();
  await flushCommandResults();
}
chrome.runtime.onInstalled.addListener(async()=>{
  try{await chrome.contextMenus.create({id:"scouterbird-send-selection",title:"Send selection to ScouterBird",contexts:["selection"]});}catch{}
  chrome.alarms.create("scouterbird-recovery",{periodInMinutes:1});
  await recover().catch(()=>{});
});
chrome.runtime.onStartup.addListener(async()=>{
  chrome.alarms.create("scouterbird-recovery",{periodInMinutes:1});
  await recover().catch(()=>{});
});
chrome.alarms.onAlarm.addListener(alarm=>{if(alarm.name==="scouterbird-recovery"){startCommandPolling();void ensureBridgeToken().catch(()=>{});void syncOpenTabs().catch(()=>{});void flushOutbox().catch(()=>{});void flushCommandResults().catch(()=>{});}});
chrome.tabs.onCreated.addListener(()=>void syncOpenTabs().catch(()=>{}));
chrome.tabs.onRemoved.addListener(()=>void syncOpenTabs().catch(()=>{}));
chrome.tabs.onReplaced.addListener(()=>void syncOpenTabs().catch(()=>{}));
chrome.tabs.onActivated.addListener(()=>void syncOpenTabs().catch(()=>{}));
chrome.tabs.onUpdated.addListener((_id,change)=>{if(change.status==="complete"||change.title||change.url)void syncOpenTabs().catch(()=>{});});
chrome.windows.onFocusChanged.addListener(()=>void syncOpenTabs(true).catch(()=>{}));

chrome.action.onClicked.addListener(async(tab)=>{
  if(!tab?.id||!readableTab(tab))return;
  const origin=new URL(tab.url).origin+"/*";
  try{
    // Toolbar activation is a user gesture, so Chrome can request access to this site here.
    const granted=await chrome.permissions.request({origins:[origin]});
    if(!granted){
      await chrome.action.setBadgeText({tabId:tab.id,text:"!"});
      await chrome.action.setTitle({tabId:tab.id,title:"ScouterBird needs permission to read this site"});
      return;
    }
    const result=await scanTabs([tab.id],"Read the active page for ScouterBird",true);
    if(result.captured.length){
      await chrome.action.setBadgeBackgroundColor({tabId:tab.id,color:"#23865a"});
      await chrome.action.setBadgeText({tabId:tab.id,text:"✓"});
      await chrome.action.setTitle({tabId:tab.id,title:"Page sent to ScouterBird"});
    }else{
      await chrome.action.setBadgeBackgroundColor({tabId:tab.id,color:"#b7791f"});
      await chrome.action.setBadgeText({tabId:tab.id,text:"!"});
      await chrome.action.setTitle({tabId:tab.id,title:"ScouterBird could not read this page"});
    }
  }catch(error){
    await chrome.action.setBadgeBackgroundColor({tabId:tab.id,color:"#b42318"});
    await chrome.action.setBadgeText({tabId:tab.id,text:"!"});
    await chrome.action.setTitle({tabId:tab.id,title:"ScouterBird page capture failed: "+String(error).slice(0,120)});
  }
});

async function captureTab(tab,goal,highlight=false,fullPageContext=false){
  if(!readableTab(tab))return{skipped:true,title:tab?.title||"Restricted browser page",url:tab?.url||""};
  const origin=new URL(tab.url).origin+"/*";
  const granted=await chrome.permissions.contains({origins:[origin]});
  if(!granted)return{skipped:true,permissionRequired:origin,title:tab.title,url:tab.url};
  await chrome.scripting.executeScript({target:{tabId:tab.id},files:["content.js"]});
  const response=await chrome.tabs.sendMessage(tab.id,{type:"SCOUTER_CAPTURE",goal,highlight});
  if(!response?.context)throw new Error(response?.error||"The page did not return readable content.");
  return{...response.context,text:String(response.context.text||"").slice(0,fullPageContext?80000:MAX_PAGE_TEXT),active:Boolean(tab.active),tabId:tab.id};
}

async function scanTabs(tabIds,goal,notifyDesktop=true,fullPageContext=false){
  const allTabs=await chrome.tabs.query({}),requested=new Set((tabIds||[]).map(Number));
  const targets=allTabs.filter(tab=>requested.has(tab.id)&&readableTab(tab)).slice(0,40),captured=[],skipped=[];
  const results=new Array(targets.length);let nextIndex=0;
  const worker=async()=>{while(true){const index=nextIndex++;if(index>=targets.length)return;const tab=targets[index];try{results[index]=await captureTab(tab,String(goal||""),false,fullPageContext);}catch(error){results[index]={skipped:true,title:tab.title,url:tab.url,error:String(error)};}}};
  await Promise.all(Array.from({length:Math.min(4,targets.length)},()=>worker()));
  for(const result of results){if(result.skipped)skipped.push(result);else captured.push(result);}
  const payload={goal:String(goal||""),tabs:captured,skipped,source:"scouterbird-browser-extension",createdAt:new Date().toISOString()};
  await chrome.storage.local.set({[CONTEXT_KEY]:payload});
  if(captured.length&&notifyDesktop)await enqueue({kind:"context",data:payload});
  return{captured,skipped,payload,queued:notifyDesktop&&captured.length>0};
}

chrome.runtime.onMessage.addListener((message,_sender,sendResponse)=>{
  if(message?.type==="SB_CAPTURE_SELECTION"){
    const text=String(message.text||"").trim().slice(0,20000);
    if(!text){sendResponse({ok:false,error:"No selected text"});return false;}
    const payload={goal:"Selected passage from browser",tabs:[{title:String(message.title||"").slice(0,500),url:String(message.url||"").slice(0,2000),text,selection:text,active:true}],source:"selection-pill",createdAt:new Date().toISOString()};
    chrome.storage.local.set({[CONTEXT_KEY]:payload}).then(()=>enqueueAndWait({kind:"context",data:payload})).then(id=>sendResponse({ok:true,id})).catch(error=>sendResponse({ok:false,error:String(error)}));
    return true;
  }
  if(message?.type==="SB_GET_TABS"){syncOpenTabs().then(tabs=>sendResponse({tabs})).catch(error=>sendResponse({error:String(error)}));return true;}
  if(message?.type==="SB_SCAN_TABS"){scanTabs(message.tabIds,String(message.goal||"")).then(sendResponse).catch(error=>sendResponse({error:String(error)}));return true;}
  if(message?.type==="SB_GET_LATEST_CONTEXT"){chrome.storage.local.get(CONTEXT_KEY).then(result=>sendResponse({payload:result[CONTEXT_KEY]||null}));return true;}
  if(message?.type==="SB_CONNECT_BRIDGE"){recover().then(()=>sendResponse({ok:true})).catch(error=>sendResponse({ok:false,error:String(error)}));return true;}
  if(message?.type==="SB_RETRY_BRIDGE"){flushOutbox().then(()=>sendResponse({ok:true})).catch(error=>sendResponse({ok:false,error:String(error)}));return true;}
});

chrome.contextMenus.onClicked.addListener(async(info,tab)=>{
  if(info.menuItemId!=="scouterbird-send-selection"||!tab?.id||!info.selectionText)return;
  const payload={goal:"Selected passage from browser",tabs:[{title:tab.title||"",url:tab.url||"",text:info.selectionText,selection:info.selectionText,active:true}],source:"context-menu",createdAt:new Date().toISOString()};
  await chrome.storage.local.set({[CONTEXT_KEY]:payload});
  await enqueue({kind:"context",data:payload});
});