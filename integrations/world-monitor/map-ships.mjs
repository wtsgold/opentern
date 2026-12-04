// SPDX-License-Identifier: AGPL-3.0-only
import {t,node,button,number,date,request,metric,icon,link} from '/opentern-ui.mjs';
let config={enabled:false,minMinutes:30,radiusM:250,source:'iran'};try{config={...config,...JSON.parse(localStorage.getItem('ot-stationary-config')||'{}')};}catch{}
let snapshot=null,drawer=null,layer=null,pending=false,projectionAt=0;
const markers=new Map();
async function refresh(){if(pending||!config.enabled)return;pending=true;try{snapshot=await request('ships');if(drawer)renderDetails();}catch{snapshot=null;}finally{pending=false;}renderCount();}
async function configure(){try{snapshot=await request('ships',config);localStorage.setItem('ot-stationary-config',JSON.stringify(config));if(config.enabled)await refresh();else{for(const marker of markers.values())marker.remove();markers.clear();}}catch{config.enabled=false;}renderCount();}
function plotted(){return [...new Map([...(snapshot?.reported||[]),...(snapshot?.stationary||[])].map(s=>[s.mmsi,s])).values()];}
function renderCount(){const label=document.querySelector('#ot-stationary-count');if(label){label.textContent=snapshot?.observed?number(plotted().length):t('unknown');label.title=t('stationary')+': '+number(snapshot?.stationaryCount)+' · '+t('reported')+': '+number(snapshot?.reportedCount);}}
function renderDetails(selected){
  if(!drawer)return;drawer.replaceChildren();const header=node('div',undefined,'ot-drawer-header');header.append(node('h2',t('shipTitle')),button('close',()=>{drawer.remove();drawer=null;}));drawer.append(header,node('p',t('shipNote'),'ot-note'),node('p',t('shipsScope'),'ot-note'));
  const source=node('select');source.setAttribute('aria-label',t('shipSource'));for(const [id,key] of [['iran','iranSource'],['baltic','balticSource']]){const option=node('option',t(key));option.value=id;source.append(option);}source.value=config.source;source.addEventListener('change',()=>{config.source=source.value;configure().then(()=>{window.dispatchEvent(new CustomEvent('opentern:transport-focus',{detail:source.value==='baltic'?{lat:60,lon:23}:{lat:26,lon:56}}));renderDetails();});});drawer.append(node('p',t('shipSource')),source,node('p',t(config.source==='baltic'?'balticScope':'iranScope'),'ot-note'));if(config.source==='baltic')drawer.append(link('Fintraffic · CC BY 4.0','https://www.digitraffic.fi/en/marine-traffic/'));
  const minutes=node('select');minutes.setAttribute('aria-label',t('duration'));for(const value of [5,15,30,60,120,1440]){const option=node('option',value+' '+t('minutes'));option.value=value;minutes.append(option);}minutes.value=config.minMinutes;minutes.addEventListener('change',()=>{config.minMinutes=Number(minutes.value);configure().then(()=>renderDetails());});
  const radius=node('select');radius.setAttribute('aria-label',t('radius'));for(const value of [100,250,500,1000]){const option=node('option',value+' m');option.value=value;radius.append(option);}radius.value=config.radiusM;radius.addEventListener('change',()=>{config.radiusM=Number(radius.value);configure().then(()=>renderDetails());});drawer.append(node('p',t('duration')),minutes,node('p',t('radius')),radius);
  if(!snapshot?.observed){drawer.append(node('p',t('noShips'),'ot-note'));return;}
  metric(drawer,'observed',number(snapshot.observed));metric(drawer,'stationary',number(snapshot.stationaryCount));metric(drawer,'reported',number(snapshot.reportedCount));metric(drawer,'waiting',number(snapshot.waiting));drawer.append(node('p',t('reportedNote'),'ot-note'));
  const rows=selected?plotted().filter(row=>selected.includes(row.mmsi)):plotted();
  for(const ship of rows.slice(0,100)){const card=node('article',undefined,'ot-card');const title=node('h4');title.append(icon('anchor'),document.createTextNode(' '+(ship.name || ship.mmsi)));card.append(title);metric(card,'duration',ship.dwellMinutes===null?t('noDuration'):number(ship.dwellMinutes)+' '+t('minutes'));metric(card,'speed',number(ship.speed));metric(card,'firstSeen',date(ship.firstObservedAt));metric(card,'lastSeen',date(ship.lastObservedAt));card.append(node('p',`${ship.lat.toFixed(5)}, ${ship.lon.toFixed(5)}`),node('small',t(ship.navStatus===1?'nav1':ship.navStatus===5?'nav5':'navUnknown')));drawer.append(card);}
}
function showDetails(ids){if(!drawer){drawer=node('aside',undefined,'ot-transport-drawer');drawer.id='ot-ships-detail';document.body.append(drawer);}renderDetails(ids);}
function install(){
  const list=document.querySelector('.layer-toggles .toggle-list') || document.querySelector('.layer-toggles');
  if(!list||document.querySelector('#ot-stationary-layer'))return;
  const row=node('div',undefined,'layer-toggle-row ot-stationary-row');row.id='ot-stationary-layer';row.style.order='-3';
  const label=node('label',undefined,'ot-ship-toggle');const check=node('input');check.type='checkbox';check.checked=config.enabled;check.setAttribute('aria-label',t('shipLayer'));check.addEventListener('change',()=>{config.enabled=check.checked;configure();});const count=node('span',t('unknown'));count.id='ot-stationary-count';label.append(check,icon('anchor'),node('span',t('shipLayer')+' '),count);row.append(label,button('viewShips',()=>showDetails(),'ot-layer-details'));list.prepend(row);renderCount();
}
function paint(){
  requestAnimationFrame(paint);
  if(layer)layer.hidden=!config.enabled||!snapshot;
  if(!config.enabled||document.hidden||!snapshot || performance.now()-projectionAt<200)return;projectionAt=performance.now();
  const container=document.querySelector('#mapContainer');if(!container)return;
  if(!layer?.isConnected){layer=node('div',undefined,'ot-ship-markers');container.append(layer);markers.clear();}
  const ships=plotted(),details={points:ships};window.dispatchEvent(new CustomEvent('opentern:map-project',{detail:details}));
  if(!details.result || !details.bounds)return;
  const containerRect=container.getBoundingClientRect(),bounds=details.bounds,clusters=new Map();
  details.result.forEach((point,i)=>{if(!point||point.x<bounds.left||point.y<bounds.top||point.x>bounds.left+bounds.width||point.y>bounds.top+bounds.height)return;const key=Math.floor(point.x/44)+':'+Math.floor(point.y/44);const cluster=clusters.get(key) || {x:point.x,y:point.y,ships:[]};cluster.ships.push(ships[i]);clusters.set(key,cluster);});
  for(const [id,cluster] of clusters){let marker=markers.get(id);if(!marker){marker=node('button',undefined,'ot-ship-marker');marker.type='button';marker.append(icon('anchor'),node('span'));marker.addEventListener('click',event=>{event.preventDefault();event.stopPropagation();showDetails(marker.shipIds);});layer.append(marker);markers.set(id,marker);}marker.shipIds=cluster.ships.map(s=>s.mmsi);marker.style.left=(cluster.x-containerRect.left)+'px';marker.style.top=(cluster.y-containerRect.top)+'px';const text=cluster.ships.length>1?String(cluster.ships.length):'';if(marker.lastChild.textContent!==text)marker.lastChild.textContent=text;const ship=cluster.ships[0];marker.title=cluster.ships.length>1?t('shipLayer')+': '+cluster.ships.length:`${ship.name||ship.mmsi} · ${ship.dwellMinutes===null?t('reported'):ship.dwellMinutes+' '+t('minutes')}`;marker.setAttribute('aria-label',marker.title);}
  for(const [id,marker] of markers)if(!clusters.has(id)){marker.remove();markers.delete(id);}
}
let installing=false;new MutationObserver(records=>{if(installing||document.querySelector('#ot-stationary-layer')||!records.some(r=>r.addedNodes.length))return;installing=true;setTimeout(()=>{installing=false;install();},200);}).observe(document.documentElement,{childList:true,subtree:true});
install();if(config.enabled)configure();setInterval(()=>{if(!document.hidden)refresh();},60_000);requestAnimationFrame(paint);
