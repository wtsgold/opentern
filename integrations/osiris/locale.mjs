// SPDX-License-Identifier: MIT
// Translate static controls; source news, names and user input are preserved.
const strings={
 'Layers':['图层','圖層'],'Search':['搜索','搜尋'],'Search places':['搜索地点','搜尋地點'],'Settings':['设置','設定'],'Close':['关闭','關閉'],'Cancel':['取消','取消'],'Apply':['应用','套用'],'Save':['保存','儲存'],'Reset':['重置','重設'],
 'Live':['实时','即時'],'LIVE':['实时','即時'],'Status':['状态','狀態'],'STATUS:':['状态：','狀態：'],'Entities':['实体','實體'],'ENTITIES':['实体','實體'],'LAYERS':['图层','圖層'],
 'Map':['地图','地圖'],'MAP':['地图','地圖'],'Satellite':['卫星','衛星'],'SAT':['卫星','衛星'],'Globe':['地球','地球'],'Flat map':['平面地图','平面地圖'],'Terrain':['地形','地形'],
 'Flights':['航班','航班'],'Aircraft':['飞机','飛機'],'Maritime':['航运','航運'],'Ships':['船舶','船舶'],'Satellites':['卫星','衛星'],'Weather':['天气','天氣'],'Earthquakes':['地震','地震'],'Volcanoes':['火山','火山'],
 'Live feeds':['实时动态','即時動態'],'LIVE FEEDS':['实时动态','即時動態'],'Intelligence':['情报','情報'],'INTELLIGENCE':['情报','情報'],'Markets':['市场','市場'],'MARKETS':['市场','市場'],'Alerts':['警报','警報'],'ALERTS':['警报','警報'],
 'News':['新闻','新聞'],'NEWS':['新闻','新聞'],'World News':['全球新闻','全球新聞'],'Cyber Threats':['网络威胁','網路威脅'],'Cameras':['摄像头','攝影機'],'CCTV':['摄像头','攝影機'],
 'Drawing tools':['绘图工具','繪圖工具'],'Search map':['搜索地图','搜尋地圖'],'Data catalog':['数据目录','資料目錄'],'Data Catalog':['数据目录','資料目錄'],'DATA CATALOG':['数据目录','資料目錄'],'Directions':['路线','路線'],
 'Zoom in':['放大','放大'],'Zoom out':['缩小','縮小'],'Fullscreen':['全屏','全螢幕'],'Exit fullscreen':['退出全屏','退出全螢幕'],'Locate me':['定位到我','定位到我'],
 'OSINT Recon':['情报检索','情報檢索'],'OSINT Recon — IP lookup, network sweep, geolocation':['情报检索：IP、网络与地理位置','情報檢索：IP、網路與地理位置'],
 'Support':['支持','支持'],'SUPPORT':['支持','支持'],'OPEN SOURCE INTELLIGENCE':['开源情报','開源情報'],'No data':['暂无数据','暫無資料'],'Loading…':['加载中…','載入中…'],'Refresh':['刷新','重新整理'],'Follow':['跟随','跟隨'],'Filter':['筛选','篩選'],'All':['全部','全部'],
 'CURSOR':['光标','游標'],'LOCATION':['位置','位置'],'HOVER MAP':['移动查看地图','移動查看地圖'],'ZOOM':['缩放','縮放'],
 'REAL-TIME GLOBAL MONITORING':['全球实时监测','全球即時監測'],'· FLIGHTS · MARITIME · SATELLITES · CCTV · WEATHER · CYBER THREATS':['· 航班 · 航运 · 卫星 · 摄像头 · 天气 · 网络威胁','· 航班 · 航運 · 衛星 · 攝影機 · 天氣 · 網路威脅'],
 'SOLAR:':['太阳活动：','太陽活動：'],'Backend connection status':['后端连接状态','後端連線狀態'],'LAYERS & STATS':['图层与统计','圖層與統計'],'MARKETS & INTEL':['市场与情报','市場與情報'],'INTEL FEED':['情报动态','情報動態'],'SEARCH':['搜索','搜尋'],'OPEN SOURCE':['开源','開源'],
};
const textOrigins=new WeakMap(),attributeOrigins=new WeakMap();
let locale=localStorage.getItem('wantotrading-intel-language')||new URL(location.href).searchParams.get('lang')||'zh';
locale=locale==='en'?'en':locale==='zh-TW'?'zh-TW':'zh';
const translated=text=>locale==='en'?text:(strings[text]?.[locale==='zh-TW'?1:0]??text);
function translateChrome(){
 document.documentElement.lang=locale;
 const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);let node;
 while((node=walker.nextNode())){
  if(node.parentElement?.closest('script,style,textarea,input,[contenteditable="true"],#wanto-intel-language'))continue;
  // Only exact dictionary entries are changed, including the non-semantic HUD.
  const value=node.textContent.trim(),saved=textOrigins.get(node),source=saved&&(value===saved.source||value===saved.output)?saved.source:value;
  if(!strings[source])continue;
  const output=translated(source);textOrigins.set(node,{source,output});if(value!==output)node.textContent=node.textContent.replace(value,output);
 }
 for(const element of document.querySelectorAll('[title],[aria-label],[placeholder]')){
  if(element.closest('#wanto-intel-language'))continue;
  const origins=attributeOrigins.get(element)||{};
  for(const name of ['title','aria-label','placeholder']){
   const value=element.getAttribute(name);if(value===null)continue;
   const saved=origins[name],source=saved&&(value===saved.source||value===saved.output)?saved.source:value;if(!strings[source])continue;
   const output=translated(source);origins[name]={source,output};if(value!==output)element.setAttribute(name,output);
  }
  attributeOrigins.set(element,origins);
 }
}
function installLanguage(){
 const control=document.createElement('label');control.id='wanto-intel-language';control.style.cssText='position:fixed;top:68px;right:14px;z-index:1200;display:flex;gap:6px;align-items:center;padding:5px 7px;border:1px solid #696039;border-radius:6px;background:#101218ed;color:#d7c56b;font:11px system-ui;';
 control.append(document.createTextNode('🌐'));const select=document.createElement('select');select.setAttribute('aria-label','Language / 语言');select.style.cssText='background:#101218;color:#e8d991;border:0;font:inherit;max-width:105px;';
 for(const [value,label] of [['zh','简体中文'],['zh-TW','繁體中文'],['en','English']]){const option=document.createElement('option');option.value=value;option.textContent=label;select.append(option);}
 select.value=locale;select.addEventListener('change',()=>{locale=select.value;localStorage.setItem('wantotrading-intel-language',locale);translateChrome();});control.append(select);document.body.append(control);
 let scheduled=false;new MutationObserver(()=>{if(scheduled)return;scheduled=true;setTimeout(()=>{scheduled=false;translateChrome();},500);}).observe(document.body,{childList:true,characterData:true,subtree:true});translateChrome();
}
export function onReady(callback){if(document.documentElement.dataset.wantoIntelReady==='1')callback();else window.addEventListener('wantotrading:intel-ready',callback,{once:true});}
onReady(installLanguage);
