const TAB_KEY = "scouterBirdOpenTabs";
const CONTEXT_KEY = "scouterBirdLatestContext";
const MAX_PAGE_TEXT = 26000;
function readableTab(tab){return Boolean(tab?.id && /^https?:\/\//i.test(tab.url||""));}
async function syncOpenTabs(){
 const tabs=await chrome.tabs.query({});
 const snapshot=tabs.filter(readableTab).map(tab=>({id:tab.id,windowId:tab.windowId,title:tab.title||tab.url||"Untitled tab",url:tab.url,favIconUrl:tab.favIconUrl||"",active:Boolean(tab.active),pinned:Boolean(tab.pinned),lastAccessed:tab.lastAccessed||Date.now(),updatedAt:Date.now()}));
 await chrome.storage.local.set({[TAB_KEY]:snapshot}); return snapshot;
}
chrome.runtime.onInstalled.addListener(async()=>{await syncOpenTabs();try{chrome.contextMenus.create({id:"scouterbird-ask-selection",title:"Ask ScouterBird about this selection",contexts:["selection"]});}catch{}});
chrome.runtime.onStartup.addListener(()=>{void syncOpenTabs();});
chrome.tabs.onCreated.addListener(()=>{void syncOpenTabs();});
chrome.tabs.onRemoved.addListener(()=>{void syncOpenTabs();});
chrome.tabs.onReplaced.addListener(()=>{void syncOpenTabs();});
chrome.tabs.onActivated.addListener(()=>{void syncOpenTabs();});
chrome.tabs.onUpdated.addListener((_id,change)=>{if(change.status==="complete"||change.title||change.url)void syncOpenTabs();});
chrome.windows.onFocusChanged.addListener(()=>{void syncOpenTabs();});
async function captureTab(tab,goal){
 if(!readableTab(tab))return{skipped:true,title:tab?.title||"Restricted browser page",url:tab?.url||""};
 const origin=new URL(tab.url).origin+"/*";
 const granted=await chrome.permissions.contains({origins:[origin]});
 if(!granted)return{skipped:true,permissionRequired:origin,title:tab.title,url:tab.url};
 await chrome.scripting.executeScript({target:{tabId:tab.id},files:["content.js"]});
 const response=await chrome.tabs.sendMessage(tab.id,{type:"SCOUTER_CAPTURE",goal});
 if(!response?.context)throw new Error(response?.error||"The page did not return readable content.");
 return{...response.context,text:String(response.context.text||"").slice(0,MAX_PAGE_TEXT),active:Boolean(tab.active),tabId:tab.id};
}
async function forwardToDesktop(payload){
 return new Promise(resolve=>{
  let settled=false,port;
  const finish=result=>{if(settled)return;settled=true;try{port?.disconnect();}catch{}resolve(result);};
  try{
   port=chrome.runtime.connectNative("app.scouterbird.bridge");
   port.onMessage.addListener(message=>finish({connected:true,acknowledgement:message}));
   port.onDisconnect.addListener(()=>finish({connected:false,error:chrome.runtime.lastError?.message||"Native messaging host is not installed or ScouterBird is not ready."}));
   port.postMessage({type:"browser-context",payload});
   setTimeout(()=>finish({connected:false,error:"The desktop bridge did not acknowledge the browser context."}),2500);
  }catch(error){finish({connected:false,error:error instanceof Error?error.message:String(error)});}
 });
}
chrome.runtime.onMessage.addListener((message,_sender,sendResponse)=>{
 if(message?.type==="SB_GET_TABS"){syncOpenTabs().then(tabs=>sendResponse({tabs}));return true;}
 if(message?.type==="SB_SCAN_TABS"){
  (async()=>{
   const allTabs=await chrome.tabs.query({}),requested=new Set((message.tabIds||[]).map(Number));
   const targets=allTabs.filter(tab=>requested.has(tab.id)&&readableTab(tab)),captured=[],skipped=[];
   for(const tab of targets){try{const result=await captureTab(tab,String(message.goal||""));if(result.skipped)skipped.push(result);else captured.push(result);}catch(error){skipped.push({title:tab.title,url:tab.url,error:error instanceof Error?error.message:String(error)});}}
   const payload={goal:String(message.goal||""),tabs:captured,source:"scouterbird-browser-extension",createdAt:new Date().toISOString()};
   await chrome.storage.local.set({[CONTEXT_KEY]:payload});
   let bridge={connected:false,error:"No readable tabs were captured."};if(captured.length)bridge=await forwardToDesktop(payload);
   sendResponse({captured,skipped,bridge,payload});
  })().catch(error=>sendResponse({error:error instanceof Error?error.message:String(error)}));return true;
 }
 if(message?.type==="SB_GET_LATEST_CONTEXT"){chrome.storage.local.get(CONTEXT_KEY).then(result=>sendResponse({payload:result[CONTEXT_KEY]||null}));return true;}
});
chrome.contextMenus?.onClicked.addListener(async(info,tab)=>{
 if(info.menuItemId!=="scouterbird-ask-selection"||!tab?.id||!info.selectionText)return;
 const payload={goal:"Explain and help me use this selected passage.",tabs:[{title:tab.title||"",url:tab.url||"",text:info.selectionText,selection:info.selectionText,active:true}],source:"context-menu",createdAt:new Date().toISOString()};
 await chrome.storage.local.set({[CONTEXT_KEY]:payload});await forwardToDesktop(payload);
});