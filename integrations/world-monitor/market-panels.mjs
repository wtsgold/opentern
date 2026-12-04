// SPDX-License-Identifier: AGPL-3.0-only
import {t,node,button,number,date,money,link,request,field,metric,textRecord,icon} from '/opentern-ui.mjs';
import {createReadState} from '/opentern-read-state.mjs';
import {newsMarkets} from '/opentern-news-filter.mjs';
const controllers=new WeakMap();
const note=(parent,key)=>parent.append(node('p',t(key),'ot-note'));
function stateLine(parent,status){parent.append(node('p',t(status),'ot-source-status'));}
function makeController(body,key){
  const toolbar=node('div',undefined,'ot-monitor-toolbar'),status=node('div'),content=node('div',undefined,'ot-monitor-records');
  const settings=node('details',undefined,'ot-monitor-settings');settings.append(node('summary',t('settings')));
  body.append(toolbar,settings,status,content);
  let busy=false,data,limit=20,signature='';
  const panel=body.closest('.panel'),header=panel?.querySelector('.panel-header-left');header?.prepend(icon(key));
  const badge=node('span',undefined,'panel-new-badge ot-unread-badge');badge.hidden=true;header?.append(badge);
  let saved=[];try{saved=JSON.parse(localStorage.getItem('ot-read-'+key)||'[]');}catch{}const reads=createReadState(Array.isArray(saved)?saved:[]);
  const currentIds=()=>[...new Set([...(data?.rows||[]),...(data?.media||[])].map(r=>String(r.id)))];
  function countUnread(){const n=reads.count(currentIds());badge.hidden=!n;badge.textContent=number(n)+' '+t('new');panel?.classList.toggle('has-new',n>0);}
  function mark(card){const id=card.dataset.eventId;reads.mark(id);card.classList.remove('ot-unread');card.querySelector('.ot-item-new')?.remove();try{localStorage.setItem('ot-read-'+key,JSON.stringify(reads.snapshot()));}catch{}countUnread();}
  const readObserver=new IntersectionObserver(entries=>{for(const {target,isIntersecting,intersectionRatio} of entries){target.dataset.readVisible=String(isIntersecting&&intersectionRatio>=.5);if(isIntersecting&&intersectionRatio>=.5)setTimeout(()=>{if(target.isConnected&&target.dataset.readVisible==='true'&&!document.hidden)mark(target);},1200);}},{threshold:[0,.5]});
  function decorate(){readObserver.disconnect();for(const card of content.querySelectorAll('[data-event-id]'))if(!reads.has(card.dataset.eventId)){card.classList.add('ot-unread');card.prepend(node('span',t('new'),'ot-item-new'));card.addEventListener('click',()=>mark(card),{once:true});readObserver.observe(card);}countUnread();}
  const automatic=node('span',t('autoRefresh'),'ot-auto-refresh');toolbar.append(automatic);
  const update=async()=>{if(busy)return;busy=true;try{data=await request(key);const next=JSON.stringify(data,(k,v)=>['fetchedAt','nextReadAt'].includes(k)?undefined:v);if(next!==signature){signature=next;render(data);}automatic.title=t('time')+': '+date(new Date().toISOString());automatic.classList.remove('ot-refresh-error');}catch{status.replaceChildren(node('p',t('unavailable'),'ot-note'));automatic.classList.add('ot-refresh-error');}finally{busy=false;}};
  toolbar.append(button('refresh',update));
  let render=()=>{};
  if(key==='whales'){
    const min=field(settings,'minimumUsd','number',1000000);min.min='100000';const btc=field(settings,'minimumBtc','number',100);btc.min='1';
    const credential=field(settings,'whaleKey','password');const labels=field(settings,'labels','textarea');
    note(settings,'keySession');note(settings,'whaleCost');
    settings.append(button('apply',async()=>{
      const input=credential.value;credential.value='';
      try{await request(key,{enabled:true,minimumUsd:Number(min.value),minimumBtc:Number(btc.value),...(input?{key:input}:{}),labels:labels.value.split('\n').filter(l=>l.trim()).map(line=>{const [address,entity]=line.split('|').map(v=>v.trim());return {address,entity};})});settings.open=false;await update();}catch{status.replaceChildren(node('p',t('requestFailed'),'ot-note'));}
    }));
    toolbar.prepend(button('start',async()=>{try{await request(key,{enabled:true});await update();}catch{status.replaceChildren(node('p',t('requestFailed')));}}),button('stop',async()=>{await request(key,{enabled:false});await update();}));
    render=value=>{
      content.replaceChildren();status.replaceChildren();stateLine(status,(value.enabled?'connected':'off'));note(content,'whaleNote');
      panel?.classList.toggle('ot-market-empty',!['all','crypto'].includes(window.openternNewsMarket||'all'));
      metric(content,'records',number(value.rows.length));metric(content,'source','BTC: '+t(value.btcStatus)+' · Whale Alert: '+t(value.paidStatus));
      for(const coverage of value.coverage ?? [])content.append(node('small',`${coverage.symbol}: ${coverage.available?`${t('partial')} · ${number(coverage.observed)} · ${date(coverage.oldestAt)} – ${date(coverage.newestAt)}`:t('unavailable')}`,'ot-coverage'));
      const totals=node('details');totals.append(node('summary',t('flowTotals')));
      if(!Object.keys(value.totals).length)note(totals,'unknown_flow');
      for(const [symbol,total] of Object.entries(value.totals)){totals.append(node('strong',symbol));metric(totals,'inflow',money(total.inUsd));metric(totals,'outflow',money(total.outUsd));}content.append(totals);
      for(const row of value.rows.slice(0,limit)){
        const card=node('article',undefined,'ot-card ot-whale-record');card.dataset.eventId=row.id;
        card.append(node('strong',row.symbol+' · '+t(row.direction==='unknown'?'unknown_flow':row.direction)));metric(card,'amount',number(row.amount));metric(card,'usd',money(row.valueUsd));
        if(row.amountKind)card.append(node('small',t(row.amountKind),'ot-note'));
        card.append(node('p',`${row.fromOwner?.entity || row.from || t('unknown')} → ${row.toOwner?.entity || row.to || t('unknown')}`));
        card.append(node('small',`${t(row.status)} · ${date(row.timestamp || row.receivedAt)} · ${row.source}`),link(t('original'),row.url));content.append(card);
      }
      if(!value.rows.length)note(content,'none');if(value.rows.length>limit)content.append(button('more',()=>{limit+=20;render(value);}));
      if(!settings.open&&!labels.matches(':focus'))labels.value=value.labels.map(l=>l.address+' | '+l.entity).join('\n');
    };
  }else if(key==='social'){
    const credential=field(settings,'xKey','password'),profiles=field(settings,'watchlist','textarea');profiles.rows=12;
    note(settings,'watchFormat');note(settings,'keySession');note(settings,'xCost');
    const save=async enabled=>{
      const input=credential.value;credential.value='';
      const selected=profiles.value.split('\n').filter(l=>l.trim()).map(line=>{const [group,name,handle,kind]=line.split('|').map(v=>v.trim());return {group,name,handle:handle || '',kind:kind || 'person'};});
      try{await request(key,{profiles:selected,...(enabled===undefined?{}:{enabled}),...(input?{key:input}:{})});settings.open=false;await update();}catch{status.replaceChildren(node('p',t('requestFailed')));}
    };
    settings.append(button('save',()=>save()),button('start',()=>save(true)),button('useRanking',async()=>{
      if(!data)return;const current=data.profiles.filter(p=>p.group!=='ceo20'),top=data.registry.companies.map(c=>({group:'ceo20',name:c.ceo||c.company,company:c.company,handle:c.handle||'',kind:c.kind,source:c.source,enabled:Boolean(c.handle)}));
      try{await request(key,{profiles:[...top,...current]});settings.open=false;await update();}catch{status.replaceChildren(node('p',t('requestFailed')));}
    }));note(settings,'rankingNote');
    toolbar.append(button('stop',async()=>{await request(key,{enabled:false});await update();}));
    const group=node('select');group.setAttribute('aria-label',t('all'));for(const id of ['all','tech','finance','ceo20','leaders','fed']){const option=node('option',t(id));option.value=id;group.append(option);}toolbar.append(group);
    const matched=node('label',t('matchesOnly'),'ot-filter');const check=node('input');check.type='checkbox';check.checked=true;matched.prepend(check);toolbar.append(matched);
    group.addEventListener('change',()=>data&&render(data));check.addEventListener('change',()=>data&&render(data));
    render=value=>{
      content.replaceChildren();status.replaceChildren();stateLine(status,value.status);note(content,'xNote');
      if(!value.enabled)note(content,'noX');
      metric(content,'checked',number(value.checked.length)+' / '+number(new Set(value.profiles.filter(p=>p.enabled).map(p=>p.handle.toLowerCase())).size));note(content,'coverageNote');
      content.append(node('small',t('time')+': '+date(value.lastRead),'ot-coverage'));
      const ranking=node('details');ranking.append(node('summary',`${t('rank')}: ${value.registry.asOf} · 20`),link(t('source'),value.registry.rankingSource),node('p',t('rankingNote'),'ot-note'));if(value.registry.rankingRetrievedAt)metric(ranking,'rankingRead',date(value.registry.rankingRetrievedAt));if(value.registry.rankingStale)note(ranking,'stale');
      for(const company of value.registry.companies){const row=node('p');row.append(node('span',`${company.rank}. ${company.company} · ${company.ceo} · ${t(company.kind==='unconfirmed'?'unconfirmed_account':company.kind)}`),link(' ↗',company.source));ranking.append(row);}content.append(ranking);
      const selected=rows=>rows.filter(r=>(group.value==='all'||r.group===group.value)&&(!check.checked||r.relevant)&&(!window.openternNewsMarket||window.openternNewsMarket==='all'||newsMarkets({title:r.text}).includes(window.openternNewsMarket)));
      function records(rows,secondHand=false){
        for(const row of selected(rows).slice(0,limit)){
          const card=node('article',undefined,'ot-card ot-voice-record');card.dataset.eventId=row.id;card.append(node('strong',row.name+(row.handle?' @'+row.handle:'')));
          if(row.kind)card.append(node('small',t(row.kind),'ot-coverage'));
          textRecord(card,row.text);
          if(row.topics.length)card.append(node('p',row.topics.join(' · ')+' → '+row.assets.join(', '),'ot-note'));
          card.append(node('small',date(row.timestamp)+' · '+(secondHand?t('media'):row.source)),link(t('original'),row.url));content.append(card);
        }
      }
      records(value.rows);if(!selected(value.rows).length)note(content,'none');content.append(node('h4',t('media')));records(value.media,true);
      if(!profiles.value||!profiles.matches(':focus')&&!settings.open)profiles.value=value.profiles.map(p=>[p.group,p.name,p.handle,p.kind].join(' | ')).join('\n');
    };
  }else{
    settings.hidden=true;
    let watched=new Set();try{watched=new Set(JSON.parse(localStorage.getItem('ot-prediction-watch')||'[]'));}catch{}
    const group=node('select');group.setAttribute('aria-label',t('all'));
    for(const [value,label] of [['all',t('allEvents')],['finance',t('financeEvents')],['watched',t('watched')]]){const option=node('option',label);option.value=value;group.append(option);}toolbar.append(group);group.addEventListener('change',()=>data&&render(data));
    render=value=>{
      content.replaceChildren();status.replaceChildren();if(!value.available){note(content,'unavailable');return;}if(value.stale)note(status,'stale');if(value.partial)note(status,'partial');if(value.watch)watched=new Set(value.watch);note(content,'predictionsNote');
      content.append(node('small',t('time')+': '+date(value.fetchedAt)+' · '+value.rows.length+' / 50','ot-coverage'));
      let rows=value.rows;if(group.value==='watched')rows=rows.filter(r=>watched.has(r.id));if(group.value==='finance')rows=rows.filter(r=>/econom|politic|business|finance|crypto|world|geopolit|tech/i.test(r.tags.join(' ')) || /fed|bitcoin|ethereum|oil|inflation|rate|election|president|trump|china|war/i.test(r.title));if(window.openternNewsMarket&&window.openternNewsMarket!=='all')rows=rows.filter(r=>newsMarkets({title:r.title+' '+r.markets.map(m=>m.question).join(' ')}).includes(window.openternNewsMarket));
      for(const event of rows.slice(0,limit)){
        const card=node('article',undefined,'ot-card ot-prediction-record');card.dataset.eventId=event.id;const title=textRecord(card,event.title);title.append(link(t('original'),event.url));
        card.append(button(watched.has(event.id)?'unwatch':'watch',async()=>{const next=new Set(watched);if(next.has(event.id))next.delete(event.id);else next.add(event.id);try{await request(key,{watch:[...next]});watched=next;localStorage.setItem('ot-prediction-watch',JSON.stringify([...watched]));await update();}catch{status.replaceChildren(node('p',t('requestFailed')));}}));
        metric(card,'volume',money(event.volume24h));metric(card,'liquidity',money(event.liquidity));
        if(event.closed)card.append(node('strong',t('closed'),'ot-note'));
        for(const market of event.markets.slice(0,3)){const part=node('div',undefined,'ot-prediction-outcomes');if(event.markets.length>1)textRecord(part,market.question);for(const outcome of market.outcomes)metric(part,outcome.label,outcome.probability===null?t('unknown'):number(outcome.probability*100)+'%');if(market.change24h!==null)metric(part,'change',(market.change24h>=0?'+':'')+number(market.change24h*100));if(value.changes.some(c=>c.marketId===market.id))part.append(node('strong',t('jump'),'ot-change'));card.append(part);}
        card.append(node('small',t('time')+': '+date(event.updatedAt),'ot-coverage'));content.append(card);
      }
      if(!rows.length)note(content,'none');if(rows.length>limit)content.append(button('more',()=>{limit+=20;render(value);}));
    };
  }
  const renderContent=render;render=value=>{renderContent(value);decorate();};
  const marketChange=()=>data&&render(data);window.addEventListener('opentern:news-market-change',marketChange);
  const visible=()=>{if(!document.hidden)update();};document.addEventListener('visibilitychange',visible);update();
  const interval=setInterval(()=>{if(!document.hidden&&body.isConnected)update();if(!body.isConnected){clearInterval(interval);readObserver.disconnect();document.removeEventListener('visibilitychange',visible);window.removeEventListener('opentern:news-market-change',marketChange);}},30_000);
  return {update};
}
function install(){for(const body of document.querySelectorAll('[data-ot-monitor]'))if(!controllers.has(body)){controllers.set(body,makeController(body,body.dataset.otMonitor.replace('local-','')));}}
let pending=false;new MutationObserver(records=>{if(pending||!records.some(r=>[...r.addedNodes].some(n=>n.nodeType===1 && (n.matches?.('[data-ot-monitor]')||n.querySelector?.('[data-ot-monitor]')))))return;pending=true;queueMicrotask(()=>{pending=false;install();});}).observe(document.documentElement,{childList:true,subtree:true});install();
