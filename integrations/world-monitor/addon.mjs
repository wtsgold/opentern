// SPDX-License-Identifier: AGPL-3.0-only
// wantotrading's local dashboard controls. Feed text is always inserted as text.
import '/opentern-markets.mjs';
import '/opentern-ships.mjs';
import '/opentern-news-filter.mjs';
import '/opentern-panel-titles.mjs';
const copy = {
  en: {
    language:'Language', shipping:'Shipping chokepoints', airports:'Airport delays', details:'Details', close:'Close', refresh:'Refresh', loading:'Loading…', unavailable:'Coverage unavailable', stale:'Stale data', partial:'Partial coverage', source:'Source', observed:'Observed', retrieved:'Retrieved', daily:'Daily snapshot',
    shippingNote:'Risk scores and reduced traffic do not confirm a blocked route. Daily data is not a live closure feed.',
    tankerTitle:'Tankers near Iran', tankerNote:'AIS observations within 15 minutes. Slow means ≤0.5 knots; it does not confirm anchorage or blockage. Coverage is incomplete.',
    tankerUnavailable:'No fresh tanker positions. Connect your own AIS source to obtain observed counts. Missing coverage is not zero ships.',
    hormuz:'Strait of Hormuz', persian_gulf:'Western Persian Gulf', oman:'Gulf of Oman', vessels:'Observed tankers', slow:'Slow / stationary', unknownSpeed:'Unknown speed',
    congestion:'Congestion', flow:'Flow / baseline', score:'Risk score', crossings:'24h crossings', tankers:'24h tanker crossings', warnings:'Navigation warnings', normal:'Normal', high:'High', elevated:'Elevated', low:'Low', unknown:'Unknown', green:'Low risk', yellow:'Elevated risk', red:'High risk',
    aviationNote:'FAA covers US airports. International coverage depends on the upstream sources. An advisory may affect only specific aircraft; read its conditions. Missing airports are not confirmed normal.',
    intl:'International airports', intlUnavailable:'International coverage unavailable; no global all-clear can be inferred.', noEvents:'No active events in this source.', minutes:'min', groundStop:'Ground stop', groundDelay:'Ground delay', airportClosure:'Closure notice', arrivalDelay:'Arrival delay', departureDelay:'Departure delay', freeForm:'Conditional NOTAM / advisory', deicing:'Deicing',
    translate:'Translate', original:'Show original', translating:'Translating…', translationFailed:'Translation unavailable. Retry later.', quota:'Translation quota reached. Retry later.', translationTip:'Translate this public headline and snippet with MyMemory. Only sent when you click; free daily quota applies.', translationCredit:'Machine translation · MyMemory', translatingTo:'Translate to',
  },
  zh: {
    language:'语言', shipping:'航运要道', airports:'机场延误', details:'详情', close:'关闭', refresh:'刷新', loading:'正在加载…', unavailable:'暂无数据覆盖', stale:'数据已过期', partial:'部分覆盖', source:'来源', observed:'观测时间', retrieved:'获取时间', daily:'每日快照',
    shippingNote:'风险评分或流量下降不代表航道已堵塞。此处是每日数据，并非实时封航通报。',
    tankerTitle:'伊朗周边油船', tankerNote:'仅统计 15 分钟内的 AIS 观测。低速指速度 ≤0.5 节，不等于确认锚泊或堵塞；数据覆盖不完整。',
    tankerUnavailable:'暂无新鲜油船位置。接入自己的 AIS 数据源后可查看观测数量；缺少覆盖不代表没有船。',
    hormuz:'霍尔木兹海峡', persian_gulf:'波斯湾西部', oman:'阿曼湾', vessels:'观测到的油船', slow:'低速／静止', unknownSpeed:'速度未知',
    congestion:'拥堵程度', flow:'流量／基准', score:'风险评分', crossings:'24 小时通行船数', tankers:'24 小时通行油船数', warnings:'航行警告', normal:'正常', high:'高', elevated:'升高', low:'低', unknown:'未知', green:'低风险', yellow:'风险升高', red:'高风险',
    aviationNote:'FAA 数据覆盖美国机场。国际机场取决于上游覆盖；部分通告仅限制特定机型，请阅读原始条件。没有列出的机场不代表运行正常。',
    intl:'国际机场', intlUnavailable:'国际机场暂无覆盖，不能据此判断全球航班正常。', noEvents:'该来源当前没有有效期内的事件。', minutes:'分钟', groundStop:'地面停飞', groundDelay:'地面延误', airportClosure:'关闭通告', arrivalDelay:'抵达延误', departureDelay:'出发延误', freeForm:'有条件限制／航行通告', deicing:'除冰',
    translate:'翻译', original:'查看原文', translating:'翻译中…', translationFailed:'翻译暂不可用，请稍后重试。', quota:'翻译额度已用完，请稍后重试。', translationTip:'点击后将此条公开标题和摘要发送至 MyMemory 翻译；免费服务有每日额度。', translationCredit:'机器翻译 · MyMemory', translatingTo:'翻译为',
  },
};
copy['zh-TW'] = { ...copy.zh, language:'語言', shipping:'航運要道', airports:'機場延誤', details:'詳情', close:'關閉', refresh:'重新整理', loading:'載入中…', unavailable:'暫無資料覆蓋', stale:'資料已過期', partial:'部分覆蓋', source:'來源', observed:'觀測時間', retrieved:'擷取時間', daily:'每日快照', shippingNote:'風險評分或流量下降不代表航道已堵塞。此處為每日資料，並非即時封航通報。', tankerTitle:'伊朗周邊油輪', tankerNote:'僅統計 15 分鐘內的 AIS 觀測。低速指速度 ≤0.5 節，不等於確認錨泊或堵塞；資料覆蓋不完整。', tankerUnavailable:'暫無新鮮油輪位置。接入自己的 AIS 資料源後可查看觀測數量；缺少覆蓋不代表沒有船。', hormuz:'荷莫茲海峽', persian_gulf:'波斯灣西部', oman:'阿曼灣', vessels:'觀測到的油輪', slow:'低速／靜止', unknownSpeed:'速度未知', congestion:'擁堵程度', flow:'流量／基準', score:'風險評分', crossings:'24 小時通行船數', tankers:'24 小時通行油輪數', warnings:'航行警告', normal:'正常', high:'高', elevated:'升高', low:'低', unknown:'未知', green:'低風險', yellow:'風險升高', red:'高風險', aviationNote:'FAA 資料覆蓋美國機場。國際機場取決於上游覆蓋；部分通告僅限制特定機型，請閱讀原始條件。未列出的機場不代表運作正常。', intl:'國際機場', intlUnavailable:'國際機場暫無覆蓋，不能據此判斷全球航班正常。', noEvents:'此來源目前沒有有效期內的事件。', minutes:'分鐘', groundStop:'地面停飛', groundDelay:'地面延誤', airportClosure:'關閉通告', arrivalDelay:'抵達延誤', departureDelay:'出發延誤', freeForm:'有條件限制／航行通告', deicing:'除冰', translate:'翻譯', original:'查看原文', translating:'翻譯中…', translationFailed:'翻譯暫不可用，請稍後重試。', quota:'翻譯額度已用完，請稍後重試。', translationTip:'點擊後將此條公開標題和摘要送至 MyMemory 翻譯；免費服務有每日額度。', translationCredit:'機器翻譯 · MyMemory', translatingTo:'翻譯為' };
Object.assign(copy.en,{aisConnect:'Connect AIS for this session',aisDisconnect:'Disconnect AIS',aisKey:'AISStream API key',aisNote:'The key stays in this local process until wantotrading exits. AISStream is scheduled to shut down on 31 Dec 2026; a replacement provider will be needed.',not_configured:'Not configured',connecting:'Connecting',connected:'Connected',disconnected:'Disconnected',provider_error:'Provider connection failed',about:'About this local version',sourceDownload:'Download complete source'});
Object.assign(copy.zh,{aisConnect:'连接 AIS（本次运行）',aisDisconnect:'断开 AIS',aisKey:'AISStream 数据源密钥',aisNote:'密钥仅保留在本地进程内，退出 wantotrading 时清除。AISStream 将于 2026 年 12 月 31 日停服，之后需要替换数据源。',not_configured:'未配置',connecting:'连接中',connected:'已连接',disconnected:'已断开',provider_error:'数据源连接失败',about:'关于此本地版本',sourceDownload:'下载完整源码'});
Object.assign(copy['zh-TW'],{aisConnect:'連接 AIS（本次執行）',aisDisconnect:'中斷 AIS',aisKey:'AISStream 資料源金鑰',aisNote:'金鑰僅保留在本地程序內，退出 wantotrading 時清除。AISStream 將於 2026 年 12 月 31 日停止服務，之後需要更換資料源。',not_configured:'未設定',connecting:'連接中',connected:'已連接',disconnected:'已中斷',provider_error:'資料源連接失敗',about:'關於此本地版本',sourceDownload:'下載完整原始碼'});
function lang() { const code=document.documentElement.lang; return code === 'zh-TW' ? code : code.startsWith('zh') ? 'zh' : 'en'; }
const t = key => copy[lang()][key] ?? key;
const el = (tag, text, className) => { const node=document.createElement(tag); if(text!==undefined)node.textContent=String(text); if(className)node.className=className; return node; };
const button = (text, click, className='ot-button') => { const node=el('button',text,className);node.type='button';node.addEventListener('click',click);return node; };
const number = value => typeof value==='number' && Number.isFinite(value) ? value.toLocaleString(document.documentElement.lang) : t('unknown');
function time(value) { const date=new Date(value);return value && Number.isFinite(date.getTime()) ? date.toLocaleString(document.documentElement.lang) : t('unknown'); }
function link(label,url) { const node=el('a',label);node.href=url;node.target='_blank';node.rel='noopener noreferrer';return node; }
function decode(text) { return text.replace(/&#(x[\da-f]+|\d+);|&(amp|lt|gt|quot|apos);/gi, (all,n,name) => {if(name)return {amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"}[name]; const cp=n[0].toLowerCase()==='x'?parseInt(n.slice(1),16):Number(n);return cp>0&&cp<=0x10ffff?String.fromCodePoint(cp):all;}); }

let transportData, transportPending, activeView, drawer, refreshTimer;
async function loadTransport() {
  if(transportPending)return transportPending;
  transportPending=fetch('/opentern-api/transport').then(async response=>{if(!response.ok)throw new Error();return response.json();}).then(data=>{
    transportData=data;
    const airportRows=(data.faa.rows ?? []).map(row=>({id:row.id,iata:row.iata,icao:'',name:row.name,city:'',country:'USA',location:{latitude:row.lat,longitude:row.lon},region:'AIRPORT_REGION_AMERICAS',delayType:row.type==='groundStop'?'FLIGHT_DELAY_TYPE_GROUND_STOP':row.type==='groundDelay'?'FLIGHT_DELAY_TYPE_GROUND_DELAY':row.type==='airportClosure'?'FLIGHT_DELAY_TYPE_CLOSURE':'FLIGHT_DELAY_TYPE_GENERAL',severity:row.type==='freeForm'?'FLIGHT_DELAY_SEVERITY_MINOR':'FLIGHT_DELAY_SEVERITY_MAJOR',avgDelayMinutes:row.avgDelayMinutes ?? 0,reason:row.reason,source:'FLIGHT_DELAY_SOURCE_FAA',updatedAt:new Date(row.observedAt || data.faa.retrievedAt)}));
    const intlRows=(data.international.rows ?? []).map(row=>({...row,lat:row.location?.latitude,lon:row.location?.longitude,region:(row.region||'').replace('AIRPORT_REGION_','').toLowerCase(),delayType:(row.delayType||'').replace('FLIGHT_DELAY_TYPE_','').toLowerCase(),severity:(row.severity||'').replace('FLIGHT_DELAY_SEVERITY_','').toLowerCase(),source:(row.source||'').replace('FLIGHT_DELAY_SOURCE_','').toLowerCase(),updatedAt:new Date(row.updatedAt)}));
    // Map setters consume display types, while the local APIs retain source enums.
    const faaRows=airportRows.map(row=>({...row,lat:row.location.latitude,lon:row.location.longitude,region:'americas',delayType:row.delayType.replace('FLIGHT_DELAY_TYPE_','').toLowerCase(),severity:row.severity.replace('FLIGHT_DELAY_SEVERITY_','').toLowerCase(),source:'faa'}));
    const shipping=data.shipping.available ? {chokepoints:data.shipping.rows.map(row=>({id:row.id,name:row.name,lat:row.lat,lon:row.lon,disruptionScore:row.disruption_score,status:row.status,activeWarnings:row.active_warnings,congestionLevel:row.congestion_level,affectedRoutes:[],description:t('shippingNote'),aisDisruptions:row.ais_disruptions,directions:[],directionalDwt:[],warRiskTier:row.war_risk_tier,navigationalWarningsAvailable:row.navigational_warnings_available,aisSnapshotAvailable:row.ais_snapshot_available})),fetchedAt:data.shipping.observedAt,upstreamUnavailable:data.shipping.partial} : null;
    window.dispatchEvent(new CustomEvent('opentern:transport-data',{detail:{chokepoints:shipping,airports:[...faaRows,...intlRows]}}));
    if(drawer)renderDrawer();
    return data;
  }).finally(()=>{transportPending=null;});
  return transportPending;
}
function focus(lat,lon) { window.dispatchEvent(new CustomEvent('opentern:transport-focus',{detail:{lat,lon}})); }
function note(parent,key) { parent.append(el('p',t(key),'ot-note')); }
function metric(parent,label,value) { const row=el('div',undefined,'ot-metric');row.append(el('span',t(label)),el('strong',value));parent.append(row); }
function renderDrawer() {
  if(!drawer)return;
  drawer.replaceChildren();
  const header=el('div',undefined,'ot-drawer-header');header.append(el('h2',t(activeView)),button(t('refresh'),async()=>{try{await loadTransport();}catch{drawer.append(el('p',t('unavailable'),'ot-note'));}}),button(t('close'),()=>{drawer.remove();drawer=null;clearInterval(refreshTimer);}));drawer.append(header);
  if(!transportData){note(drawer,'loading');return;}
  if(activeView==='shipping'){
    note(drawer,'shippingNote');
    const section=el('section');section.append(el('h3',t('tankerTitle')));note(section,'tankerNote');
    const tankers=transportData.tankers;
    if(!tankers.available)note(section,'tankerUnavailable');
    else for(const region of tankers.regions){const card=el('div',undefined,'ot-card');card.append(el('h4',t(region.id)));metric(card,'vessels',number(region.observed));metric(card,'slow',number(region.slow));metric(card,'unknownSpeed',number(region.unknownSpeed));card.append(el('small',t('observed')+': '+time(tankers.observedAt)));section.append(card);}
    const config=el('details');config.append(el('summary',t('aisKey')+' · '+t(transportData.aisStatus || 'not_configured')));
    const input=el('input');input.type='password';input.autocomplete='off';input.placeholder=t('aisKey');input.setAttribute('aria-label',t('aisKey'));
    const connect=button(t('aisConnect'),async()=>{connect.disabled=true;try{const response=await fetch('/opentern-api/ais-key',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({key:input.value.trim()})});input.value='';if(!response.ok)throw new Error();await loadTransport();}catch{config.append(el('p',t('provider_error')));}finally{connect.disabled=false;}});
    config.append(input,connect,button(t('aisDisconnect'),async()=>{await fetch('/opentern-api/ais-key',{method:'POST',headers:{'content-type':'application/json'},body:'{"key":""}'});await loadTransport();}),el('p',t('aisNote'),'ot-note'),link('AISStream','https://aisstream.io/documentation.html'));section.append(config);drawer.append(section);
    const data=transportData.shipping;
    if(!data.available){note(drawer,'unavailable');return;}
    drawer.append(el('p',`${t('daily')} · ${data.snapshotDate} · ${t('observed')}: ${time(data.observedAt)}${data.stale?' · '+t('stale'):''}${data.partial?' · '+t('partial'):''}`,'ot-note'));
    for(const row of [...data.rows].sort((a,b)=>(b.disruption_score??0)-(a.disruption_score??0))){
      const card=el('article',undefined,'ot-card');card.append(button(chokepointName(row),()=>focus(row.lat,row.lon),'ot-title-button'),el('span',t(row.status),'ot-risk ot-risk-'+row.status));
      metric(card,'score',number(row.disruption_score));metric(card,'congestion',t(row.congestion_level)||t('unknown'));metric(card,'flow',typeof row.flow_ratio==='number'?number(row.flow_ratio*100)+'%':t('unknown'));metric(card,'crossings',number(row.todayTotal));metric(card,'tankers',number(row.todayTanker));metric(card,'warnings',number(row.active_warnings));drawer.append(card);
    }
    drawer.append(link('WorldMonitor · CC BY 4.0',data.source),el('p',data.attribution,'ot-note'));
  }else{
    note(drawer,'aviationNote');
    const faa=transportData.faa;drawer.append(el('h3','FAA · '+(lang()==='en'?'United States':lang()==='zh-TW'?'美國':'美国')));
    if(!faa.available)note(drawer,'unavailable');
    else{
      drawer.append(el('p',t('retrieved')+': '+time(faa.retrievedAt),'ot-note'));
      if(!faa.rows.length)note(drawer,'noEvents');
      for(const row of faa.rows){const card=el('article',undefined,'ot-card ot-translatable');card.append(button(`${row.iata} · ${row.name}`,()=>focus(row.lat,row.lon),'ot-title-button'),el('strong',t(row.type)),el('p',row.reason,'ot-source-text'));if(row.avgDelayMinutes!==null)metric(card,'groundDelay',number(row.avgDelayMinutes)+' '+t('minutes'));if(row.range)card.append(el('p',row.range));card.append(el('small',t('observed')+': '+time(row.observedAt)));drawer.append(card);}
      drawer.append(link(t('source')+': FAA NAS',faa.source));
    }
    drawer.append(el('h3',t('intl')));
    const intl=transportData.international;
    if(!intl.available)note(drawer,'intlUnavailable');
    else{
      drawer.append(el('p',`${t('partial')} · ${number(intl.covered)} / ${number(intl.covered+intl.unknown)}`,'ot-note'));
      for(const row of intl.rows){const card=el('article',undefined,'ot-card ot-translatable');card.append(button(row.iata+' · '+row.name,()=>focus(row.location?.latitude,row.location?.longitude),'ot-title-button'),el('p',row.reason,'ot-source-text'),el('small',t('observed')+': '+time(row.updatedAt)));drawer.append(card);}
    }
  }
}
function chokepointName(row) {
  if(lang()==='en')return row.name;
  if(lang()==='zh-TW')return ({hormuz_strait:'荷莫茲海峽',suez:'蘇伊士運河',bab_el_mandeb:'曼德海峽',malacca_strait:'麻六甲海峽',panama:'巴拿馬運河',bosphorus:'博斯普魯斯海峽',cape_of_good_hope:'好望角',gibraltar:'直布羅陀海峽',taiwan_strait:'臺灣海峽',lombok_strait:'龍目海峽',korea_strait:'朝鮮海峽',dover_strait:'多佛海峽',kerch_strait:'刻赤海峽'})[row.id] ?? row.name;
  return ({hormuz:'霍尔木兹海峡',strait_hormuz:'霍尔木兹海峡',hormuz_strait:'霍尔木兹海峡',suez:'苏伊士运河',bab_el_mandeb:'曼德海峡',malacca:'马六甲海峡',malacca_strait:'马六甲海峡',panama:'巴拿马运河',bosphorus:'博斯普鲁斯海峡',cape_of_good_hope:'好望角',gibraltar:'直布罗陀海峡',taiwan:'台湾海峡',taiwan_strait:'台湾海峡',lombok:'龙目海峡',lombok_strait:'龙目海峡',korea_strait:'朝鲜海峡',sunda:'巽他海峡',danish_straits:'丹麦海峡',dover:'多佛海峡',dover_strait:'多佛海峡',kerch:'刻赤海峡',kerch_strait:'刻赤海峡'})[row.id] ?? row.name;
}
function openDrawer(view) {
  activeView=view;
  if(!drawer){drawer=el('aside',undefined,'ot-transport-drawer');drawer.setAttribute('aria-label',t(view));document.body.append(drawer);}
  renderDrawer();loadTransport().catch(()=>{if(drawer){drawer.replaceChildren(button(t('close'),()=>{drawer.remove();drawer=null;clearInterval(refreshTimer);}),el('p',t('unavailable')));}});
  clearInterval(refreshTimer);refreshTimer=setInterval(()=>{if(!document.hidden)loadTransport().catch(()=>{});},120_000);
}

function installHeader() {
  const right=document.querySelector('.header-right');
  if(!right || document.querySelector('#ot-language'))return;
  const label=el('label',undefined,'ot-language');label.title=t('language');
  label.append(el('span','🌐'));const select=el('select');select.id='ot-language';select.setAttribute('aria-label',t('language'));
  for(const [code,title] of [['zh','简体中文'],['zh-TW','繁體中文'],['en','English']]){const option=el('option',title);option.value=code;select.append(option);}
  select.value=lang();select.addEventListener('change',()=>{localStorage.setItem('wm-locale-explicit',select.value);const url=new URL(location.href);url.searchParams.delete('lang');location.replace(url.href);});label.append(select);right.append(label);
}
function installSourceNotice(){
  const grid=document.querySelector('#panelsGrid');if(!grid || document.querySelector('#ot-source-notice'))return;
  const notice=el('details',undefined,'ot-source-notice');notice.id='ot-source-notice';
  const download=link(t('sourceDownload'),'/opentern-source');download.removeAttribute('target');download.download='worldmonitor-source.zip';
  notice.append(el('summary',t('about')),el('p','World Monitor · AGPL-3.0-only · wantotrading local integration'),download,link(lang()==='en'?'Upstream':'上游','https://github.com/koala73/worldmonitor'));grid.after(notice);
}
function localizeRemainingChrome(){
  if(lang()==='en')return;
  const map=lang()==='zh-TW'?{'Forex & Currencies':'外匯與貨幣','Fixed Income':'固定收益','Good News':'好消息','MISSION':'任務'}:{'Forex & Currencies':'外汇与货币','Fixed Income':'固定收益','Good News':'好消息','MISSION':'任务'};
  const mission={
    'Mission':['任务','任務'],
    'Start with a view':['选择一个视图','選擇一個檢視'],'Active view':['当前视图','目前檢視'],'What do you want to watch?':['你想关注什么？','你想關注什麼？'],
    'Breaking World News':['全球突发新闻','全球突發新聞'],'Markets & Macro':['市场与宏观','市場與總體經濟'],'Crisis & Security':['危机与安全','危機與安全'],'Track a Country':['关注一个国家','關注一個國家'],
    'Live headlines, regional feeds, webcams, and world events.':['实时头条、地区新闻、摄像头与全球事件。','即時頭條、地區新聞、攝影機與全球事件。'],
    'Equities, commodities, macro signals, and market breadth.':['股票、大宗商品、宏观信号与市场广度。','股票、大宗商品、總體經濟訊號與市場廣度。'],
    'Active conflicts, military posture, instability, and alerts.':['冲突、军事动态、不稳定因素与警报。','衝突、軍事動態、不穩定因素與警報。'],
    'Instability, sanctions, advisories, and risk in one view.':['集中查看不稳定因素、制裁、提示与风险。','集中查看不穩定因素、制裁、提示與風險。'],
    'Quick Country Brief':['国家简报','國家簡報'],'More countries…':['更多国家…','更多國家…'],'Keep default view':['保留默认视图','保留預設檢視'],'Reset':['重置','重設'],
    'US':['美国','美國'],'Ukraine':['乌克兰','烏克蘭'],'Iran':['伊朗','伊朗'],'Israel':['以色列','以色列'],'China':['中国','中國'],'Taiwan':['台湾','臺灣'],
  };
  for(const [key,value] of Object.entries(mission))map[key]=value[lang()==='zh-TW'?1:0];
  for(const node of document.querySelectorAll('.panel-title,.variant-label,.mission-preset-label,.mission-preset-button__label,.mission-preset-popover span,.mission-preset-popover strong,.mission-preset-popover button,.mission-preset-popover option')){
    if(node.children.length)continue;
    const key=node.textContent?.trim(),more=key?.match(/^More views \((\d+)\)$/);
    if(map[key])node.textContent=map[key];else if(more)node.textContent=(lang()==='zh-TW'?'更多檢視':'更多视图')+' ('+more[1]+')';
  }
}

const translationState=new WeakMap();
function installTranslations(root=document) {
  for(const item of root.querySelectorAll('.item[data-news-id],.item[data-news-title],.item.cluster')){
    if(item.querySelector('.ot-translate'))continue;
    const title=item.querySelector('.item-title');if(!title)continue;
    const snippet=item.querySelector('.item-snippet');
    const state={title:title.textContent, snippet:snippet?.textContent, translated:false};translationState.set(item,state);
    const control=button(t('translate'),async event=>{
      event.preventDefault();event.stopPropagation();
      if(state.translated){title.textContent=state.title;if(snippet)snippet.textContent=state.snippet;item.querySelector('.ot-translation-note')?.remove();state.translated=false;control.textContent=t('translate');return;}
      control.disabled=true;control.textContent=t('translating');item.querySelector('.ot-translation-note')?.remove();
      try{
        let source=item.querySelector('.lang-badge')?.textContent?.trim().toLowerCase();
        if(!source || !/^[a-z]{2}(-[a-z]{2})?$/.test(source))source=/[\u3400-\u9fff]/u.test(state.title)?'zh':'en';
        const target=lang();
        const parts=[state.title,...(state.snippet?[state.snippet]:[])];
        const response=await fetch('/opentern-api/translate',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({text:parts.join('\n'),source,target})});
        if(!response.ok)throw new Error(response.status===429?'quota':'translationFailed');
        const data=await response.json();const translated=decode(data.text).split('\n');
        if(!item.isConnected)return;
        title.textContent=translated[0];if(snippet && translated.length>1)snippet.textContent=translated.slice(1).join('\n');
        state.translated=true;item.append(el('small',t('translationCredit'),'ot-translation-note'));control.textContent=t('original');
      }catch(error){item.append(el('small',t(error.message==='quota'?'quota':'translationFailed'),'ot-translation-note'));control.textContent=t('translate');}
      finally{control.disabled=false;}
    },'ot-translate');
    control.title=t('translationTip');
    const actions=el('div',undefined,'ot-item-actions');actions.append(control);item.append(actions);
  }
}
function installBlockTranslations(){
  for(const card of document.querySelectorAll('.insights-brief,.ot-translatable')){
    if(card.querySelector('.ot-translate'))continue;
    const source=card.querySelector('.insights-brief-text,.ot-source-text');if(!source || !source.textContent.trim())continue;
    let output;
    const control=button(t('translate'),async event=>{
      event.preventDefault();event.stopPropagation();
      if(output){output.remove();output=null;source.hidden=false;control.textContent=t('translate');return;}
      control.disabled=true;control.textContent=t('translating');
      try{
        const text=source.textContent.trim();
        const response=await fetch('/opentern-api/translate',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({text,source:/[\u3400-\u9fff]/u.test(text)?'zh':'en',target:lang()})});
        if(!response.ok)throw new Error(response.status===429?'quota':'translationFailed');
        const data=await response.json();if(!card.isConnected)return;
        output=el('div',decode(data.text),'ot-block-translation');output.append(el('small',t('translationCredit'),'ot-translation-note'));source.after(output);source.hidden=true;control.textContent=t('original');
      }catch(error){control.textContent=t('translate');control.title=t(error.message==='quota'?'quota':'translationFailed');}
      finally{control.disabled=false;}
    },'ot-translate');control.title=t('translationTip');const actions=el('div',undefined,'ot-item-actions');actions.append(control);card.append(actions);
  }
}
function installLayers() {
  for(const [key,title] of [['waterways','shipping'],['flights','airports']]){
    const row=document.querySelector(`.layer-toggle-row[data-layer="${key}"]`);if(!row)continue;
    const control=row.querySelector('.layer-toggle');const label=row.querySelector('.toggle-label') || (control?.tagName==='BUTTON'?control:null);
    if(label && label.textContent!==t(title))label.textContent=t(title);
    row.style.order=key==='waterways'?'-2':'-1';
    if(!row.querySelector('.ot-layer-details')){const detail=button(t('details'),()=>openDrawer(title),'ot-layer-details');detail.title=t(title)+' · '+t('details');row.append(detail);}
    if(control && !control.dataset.otTransport){control.dataset.otTransport='1';control.addEventListener('click',()=>{loadTransport().catch(()=>{});});}
  }
}
function install() { installHeader();installLayers();installTranslations();installBlockTranslations();installSourceNotice();localizeRemainingChrome(); }
let scheduled=false;
new MutationObserver(records=>{
  if(scheduled || !records.some(record=>[...record.addedNodes].some(node=>node.nodeType===1 && !node.classList?.contains('ot-translation-note'))))return;
  scheduled=true;setTimeout(()=>{scheduled=false;install();},150);
}).observe(document.documentElement,{childList:true,subtree:true});
document.addEventListener('keydown',event=>{if(event.key==='Escape' && drawer){drawer.remove();drawer=null;clearInterval(refreshTimer);}});
install();
