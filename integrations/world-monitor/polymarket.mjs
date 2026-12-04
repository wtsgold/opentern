// SPDX-License-Identifier: AGPL-3.0-only
export const POLY_URL='https://gamma-api.polymarket.com/events?active=true&closed=false&order=volume24hr&ascending=false&limit=50';
const array=value=>{try{return Array.isArray(value)?value:JSON.parse(value);}catch{return [];}};
export function normalizePredictionEvents(events,now=Date.now(),includeClosed=false){
  if(!Array.isArray(events))throw new Error('Invalid prediction response');
  return events.filter(e=>(includeClosed || e.active===true && e.closed===false && e.archived!==true) && /^[a-z0-9-]+$/i.test(e.slug ?? '')).map(event=>({
    id:String(event.id),title:String(event.title ?? ''),slug:event.slug,url:'https://polymarket.com/event/'+event.slug,
    volume24h:Number(event.volume24hr)||0,liquidity:Number(event.liquidity)||0,updatedAt:event.updatedAt || null,endDate:event.endDate || null,
    closed:event.closed===true,tags:(event.tags ?? []).map(t=>String(t.slug || t.label || '')).slice(0,20),
    markets:(event.markets ?? []).filter(m=>includeClosed || m.active===true && m.closed===false).slice(0,50).map(m=>{
      const outcomes=array(m.outcomes),prices=array(m.outcomePrices);
      return {id:String(m.id),question:String(m.question || event.title || ''),updatedAt:m.updatedAt || event.updatedAt || null,
        outcomes:outcomes.map((label,i)=>({label:String(label),probability:prices[i]!==null && prices[i]!=='' && Number.isFinite(Number(prices[i])) && Number(prices[i])>=0 && Number(prices[i])<=1?Number(prices[i]):null})),
        volume24h:Number(m.volume24hr)||0,liquidity:Number(m.liquidityNum ?? m.liquidity)||0,
        change24h:Number.isFinite(m.oneDayPriceChange)?m.oneDayPriceChange:null,bestBid:Number.isFinite(m.bestBid)?m.bestBid:null,bestAsk:Number.isFinite(m.bestAsk)?m.bestAsk:null};
    }),fetchedAt:new Date(now).toISOString(),source:'Polymarket Gamma',restricted:event.restricted===true,
  })).sort((a,b)=>b.volume24h-a.volume24h);
}
export function createPredictionService({fetchJson,now=Date.now,initialWatch=[],onWatch}){
  let cached=null,pending=null,expires=0;const history=new Map(),changes=new Map();
  let watched=new Set(initialWatch.filter(id=>/^\d+$/.test(id)).slice(0,20));
  const get=async()=>{
    if(cached && now()<expires)return cached;
    if(pending)return pending;
    pending=(async()=>{
      try{
        const [hot,...watchRead]=await Promise.allSettled([fetchJson(POLY_URL),...[...watched].map(id=>fetchJson('https://gamma-api.polymarket.com/events/'+id))]);
        if(hot.status!=='fulfilled'&&watchRead.every(r=>r.status!=='fulfilled'))throw new Error('Unavailable');
        const rows=hot.status==='fulfilled'?normalizePredictionEvents(hot.value,now()):[];
        for(const reading of watchRead)if(reading.status==='fulfilled')for(const event of normalizePredictionEvents([reading.value],now(),true)){const i=rows.findIndex(row=>row.id===event.id);if(i>=0)rows[i]=event;else rows.push(event);}
        for(const event of rows)for(const market of event.markets){
          const current=market.outcomes[0]?.probability;if(current===null || current===undefined)continue;
          const previous=history.get(market.id);
          if(previous && now()-previous.at<=10*60_000 && Math.abs(current-previous.value)>=0.05)changes.set(market.id,{eventId:event.id,marketId:market.id,title:market.question,from:previous.value,to:current,at:new Date(now()).toISOString()});
          history.set(market.id,{value:current,at:now()});
        }
        for(const [id,value] of changes)if(now()-Date.parse(value.at)>3600_000)changes.delete(id);
        while(history.size>3000)history.delete(history.keys().next().value);
        cached={available:true,stale:false,partial:hot.status!=='fulfilled'||watchRead.some(r=>r.status!=='fulfilled'),watch:[...watched],rows,changes:[...changes.values()],fetchedAt:new Date(now()).toISOString(),limit:50,source:POLY_URL};expires=now()+120_000;return cached;
      }catch{expires=now()+60_000;cached=cached?{...cached,stale:true,error:'provider_unavailable'}:{available:false,stale:true,rows:[],changes:[],watch:[...watched],error:'provider_unavailable'};return cached;}
    })().finally(()=>{pending=null;});return pending;
  };
  get.configure=config=>{if(!Array.isArray(config?.watch)||config.watch.length>20||!config.watch.every(id=>typeof id==='string'&&/^\d+$/.test(id)))throw Object.assign(new Error('Invalid watchlist'),{status:400});watched=new Set(config.watch);expires=0;onWatch?.([...watched]);return {watch:[...watched]};};
  get.isActive=()=>watched.size>0;
  return get;
}
