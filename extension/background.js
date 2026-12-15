chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus?.create({id:"scouterbird-ask",title:"Ask ScouterBird about selected text",contexts:["selection"]});
});
chrome.contextMenus?.onClicked.addListener(async(info,tab)=>{
  if(info.menuItemId!=="scouterbird-ask"||!tab?.id||!info.selectionText)return;
  try{
    const port=chrome.runtime.connectNative("app.scouterbird.bridge");
    port.postMessage({type:"browser-context",payload:{goal:"Explain and help me use this selected passage.",tabs:[{title:tab.title||"",url:tab.url||"",text:info.selectionText,selection:info.selectionText}],source:"context-menu",createdAt:new Date().toISOString()}});
  }catch(e){}
});
