// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {createDwellTracker} from './ships.mjs';
import {normalizeBlockscout,normalizeBtc,normalizeWhaleAlert,flowDirection,createWhaleService,TOKEN_CONTRACTS} from './whales.mjs';
import {createSocialService,normalizeXResponse,classifyStatement,validateProfiles,parseCompanyRanking} from './social.mjs';
import {normalizePredictionEvents,createPredictionService} from './polymarket.mjs';
import {newsMarkets,filterMarketNews} from './market-news.mjs';
import {readFileSync} from 'node:fs';
import {createReadState} from './read-state.mjs';
import {normalizeOpenAis,createOpenAis} from './open-ais.mjs';
const base=Date.parse('2026-01-15T12:00:00Z');
test('read state survives refresh, counts unique unread items and stays bounded',()=>{const state=createReadState(['old']);assert.equal(state.count(['old','new','new']),1);state.mark('new');assert.equal(state.count(['old','new']),0);assert.equal(createReadState(state.snapshot()).has('new'),true);for(let i=0;i<5000;i++)state.mark(String(i));assert.equal(state.snapshot().length,4000);});
test('open AIS preserves attribution, rejects stale/bad positions and separates reported anchors from observed duration',async()=>{
 const point={mmsi:999000003,geometry:{type:'Point',coordinates:[23,60]},properties:{mmsi:999000003,timestampExternal:base,sog:0,navStat:1}},data={features:[point,{...point,properties:{...point.properties,timestampExternal:base-660000}}]};
 const rows=normalizeOpenAis(data,[{mmsi:999000003,name:'Fixture vessel',shipType:80}],base);assert.equal(rows.length,1);assert.equal(rows[0].name,'Fixture vessel');const tracker=createDwellTracker({now:()=>base});tracker.configure({enabled:true,source:'baltic'});tracker.observe(rows);assert.equal(tracker.snapshot().stationaryCount,0);assert.equal(tracker.snapshot().reportedCount,1);assert.equal(tracker.snapshot().reported[0].dwellMinutes,null);tracker.configure({enabled:true,source:'iran'});assert.equal(tracker.snapshot().observed,0);
 let calls=0;const get=createOpenAis({now:()=>base,fetchJson:async url=>{calls++;return url.endsWith('vessels')?[]:data;}});await get();await get();assert.equal(calls,2);
});
test('market news supports overlapping topics and restores the original set without fetching',()=>{
  const rows=[{title:'Bitcoin ETF earnings boost Coinbase shares'},{title:'Apple earnings beat estimates',tickers:['AAPL']},{title:'Oil rises after OPEC cuts'},{title:'美联储降息，国债收益率走低'},{title:'Local museum opens'}];
  assert.deepEqual(newsMarkets(rows[0]),['crypto','stocks']);assert.equal(filterMarketNews(rows,'crypto').length,1);assert.equal(filterMarketNews(rows,'stocks').length,2);assert.equal(filterMarketNews(rows,'fx').length,1);assert.equal(filterMarketNews(rows,'macro').length,1);assert.equal(filterMarketNews(rows,'other').length,1);assert.equal(filterMarketNews(rows,'all'),rows);assert.equal(rows.length,5);
});
test('invalid social settings are atomic and watchlist edits preserve pinned identities',()=>{
  const registry={companies:[],profiles:[{group:'tech',name:'Fixture',handle:'example',kind:'person',company:'Fixture Inc',source:'https://example.com',accountId:'123'}]};
  const service=createSocialService({registry,fetchJson:async()=>({}),news:async()=>({}),now:()=>base});
  assert.throws(()=>service.configure({enabled:true}),/required/);assert.equal(service.snapshot().enabled,false);
  service.configure({profiles:[{group:'tech',name:'Fixture',handle:'example',kind:'person'}]});assert.equal(service.snapshot().profiles[0].accountId,'123');assert.equal(service.snapshot().profiles[0].company,'Fixture Inc');service.close();
});
test('whale public rate limits stop the remaining calls and observe provider cooldown',async()=>{
 let now=base,calls=0;const service=createWhaleService({now:()=>now,createSocket:()=>{const s=new EventEmitter();s.terminate=()=>{};return s;},fetchJson:async()=>{calls++;throw Object.assign(new Error(),{status:429,retryAfterMs:300000});}});
 service.configure({enabled:true});await service.poll();assert.equal(calls,1);assert.equal(service.snapshot().coverage.length,3);now+=60000;await service.poll();assert.equal(calls,1);now+=240001;await service.poll();assert.equal(calls,2);service.close();
});
test('failed prediction refresh stays stale throughout the cooldown',async()=>{
 let now=base,calls=0;const service=createPredictionService({now:()=>now,fetchJson:async()=>{calls++;if(calls>1)throw new Error();return [];}});
 assert.equal((await service()).stale,false);now+=120001;assert.equal((await service()).stale,true);assert.equal((await service()).stale,true);assert.equal(calls,2);
});
test('all configured upstream panel headings have a local Chinese translation',{skip:!process.env.OPENTERN_WORLDMONITOR_ROOT},()=>{
 const source=readFileSync(process.env.OPENTERN_WORLDMONITOR_ROOT+'/src/config/panels.ts','utf8'),titles=JSON.parse(readFileSync(new URL('./panel-titles.json',import.meta.url),'utf8'));
 const names=[...source.matchAll(/name: ['"]([^'"]+)/g)].map(match=>match[1]);assert.ok(names.length>100);
 assert.deepEqual([...new Set(names.filter(name=>!/[\u3400-\u9fff]/u.test(name)&&!/[\u3400-\u9fff]/u.test(titles[name.toLowerCase()]||'')))],[]);
});
test('media matches whole company names and does not present a company report as a CEO statement',async()=>{
 const registry={companies:[],profiles:[{group:'tech',name:'Mark Zuckerberg',company:'Meta',handle:'meta',kind:'organization'}]};
 const service=createSocialService({registry,now:()=>base,fetchJson:async()=>({}),news:async()=>({categories:{tech:{items:[{title:'Metaplanet buys Bitcoin',link:'https://example.com/1',publishedAt:base},{title:'Meta announces earnings',link:'https://example.com/2',publishedAt:base}]}}})});
 await service.pollNews();assert.equal(service.snapshot().media.length,1);assert.equal(service.snapshot().media[0].name,'Meta');assert.equal(service.snapshot().media[0].secondHand,true);service.close();
});
test('stationary means continuous distinct observations, not repeated cached points or slow speed alone',()=>{
  let now=base;const tracker=createDwellTracker({now:()=>now});tracker.configure({enabled:true,minMinutes:30,radiusM:250});
  const point=(extra={})=>({mmsi:'999000001',lat:26,lon:56,speed:0,timestamp:now,...extra});
  tracker.observe([point()]);now+=30*60000;tracker.observe([point({timestamp:base})]);assert.equal(tracker.snapshot().stationaryCount,null);
  tracker.configure({enabled:false});tracker.configure({enabled:true,minMinutes:30,radiusM:250});
  for(let i=0;i<=6;i++){now=base+i*5*60000;tracker.observe([point({lat:26+0.00001*(i%2)})]);}
  assert.equal(tracker.snapshot().stationaryCount,1);assert.equal(tracker.snapshot().stationary[0].dwellMinutes,30);
  now+=5*60000;tracker.observe([point({lat:26.01})]);assert.equal(tracker.snapshot().stationaryCount,0);
  now+=11*60000;assert.equal(tracker.snapshot().stationaryCount,null);
});
test('dwell breaks on speed, telemetry gaps and changed settings; missing speed never asserts anchorage',()=>{
  let now=base;const tracker=createDwellTracker({now:()=>now});tracker.configure({enabled:true,minMinutes:5,radiusM:250});
  for(let i=0;i<4;i++){now=base+i*2*60000;tracker.observe([{mmsi:'999000002',lat:26,lon:56,timestamp:now}]);}
  assert.equal(tracker.snapshot().stationaryCount,0);
  for(let i=0;i<4;i++){now+=2*60000;tracker.observe([{mmsi:'999000002',lat:26,lon:56,timestamp:now,speed:0}]);}
  assert.equal(tracker.snapshot().stationaryCount,1);
  now+=2*60000;tracker.observe([{mmsi:'999000002',lat:26,lon:56,timestamp:now,speed:2}]);assert.equal(tracker.snapshot().stationaryCount,0);
  tracker.configure({enabled:true,minMinutes:30,radiusM:500});assert.equal(tracker.snapshot().observed,0);
});
test('stablecoin identity and decimals are checked, unknown labels do not become exchange flows',()=>{
  const row={transaction_hash:'0x'+'a'.repeat(64),timestamp:new Date(base).toISOString(),log_index:2,from:{hash:'0x'+'1'.repeat(40)},to:{hash:'0x'+'2'.repeat(40)},token:{address_hash:TOKEN_CONTRACTS.USDT,exchange_rate:'1',decimals:'6'},total:{value:'1500000000000',decimals:'6'}};
  const normalized=normalizeBlockscout(row,'USDT',{},base);assert.equal(normalized.amount,1500000);assert.equal(normalized.direction,'unknown');assert.equal(normalized.rawAmount,'1500000000000');
  assert.equal(normalizeBlockscout({...row,token:{...row.token,address_hash:'0x'+'3'.repeat(40)}},'USDT',{},base),null);
  assert.equal(normalizeBlockscout({...row,status:'error'},'USDT',{},base),null);
  assert.equal(flowDirection({type:'exchange',entity:'Fixture venue'},{type:'exchange',entity:'Fixture venue'},'transfer'),'internal');
  assert.equal(flowDirection(null,{type:'exchange',entity:'Fixture venue'},'mint'),'mint');
});
test('Whale Alert uses documented input/output ownership, not the human-readable owner name',()=>{
  const message={type:'alert',timestamp:base/1000,blockchain:'ethereum',transaction_type:'transfer',from:'unknown wallet',to:'Fixture venue',amounts:[{symbol:'USDT',amount:1500000,value_usd:1500000}],transaction:{hash:'0x'+'b'.repeat(64),sub_transactions:[{symbol:'USDT',inputs:[{owner:'unknown'}],outputs:[{owner:'Fixture venue',owner_type:'exchange'}]}]}};
  assert.equal(normalizeWhaleAlert(message,base)[0].direction,'exchange_in');
  message.transaction.sub_transactions[0].outputs[0].owner_type=undefined;assert.equal(normalizeWhaleAlert(message,base)[0].direction,'unknown');
  const btc=normalizeBtc({hash:'c'.repeat(64),out:[{value:10000000000},{value:5000000000}],time:base/1000},base);assert.equal(btc.amount,150);assert.equal(btc.amountKind,'gross_outputs_including_change');assert.equal(btc.direction,'unknown');
});
test('whale monitoring is opt-in, bounded and never exposes the provider key',async()=>{
  let sockets=0,fetches=0;const service=createWhaleService({now:()=>base,fetchJson:async()=>{fetches++;return {items:[],next_page_params:null};},createSocket:()=>{sockets++;const socket=new EventEmitter();socket.send=()=>{};socket.terminate=()=>{};return socket;}});
  await service.poll();assert.equal(fetches,0);assert.equal(sockets,0);
  service.configure({enabled:true,key:'synthetic_fixture_provider'});assert.equal(sockets,2);await service.poll();assert.equal(fetches,3);await service.poll();assert.equal(fetches,3);assert.ok(!JSON.stringify(service.snapshot()).includes('synthetic_fixture_provider'));service.close();
});
test('X original posts require a selected actual author; account ID pinning rejects handle reassignment',()=>{
  const profiles=validateProfiles([{group:'tech',name:'Fixture voice',handle:'fixture_voice',accountId:'123',kind:'person'}]);
  const response={data:[{id:'456',author_id:'123',created_at:new Date(base).toISOString(),text:'Interest rates and bitcoin'}],includes:{users:[{id:'123',username:'fixture_voice',name:'Fixture voice'}]}};
  assert.equal(normalizeXResponse(response,profiles,base).length,1);response.data[0].author_id='999';response.includes.users[0].id='999';assert.equal(normalizeXResponse(response,profiles,base).length,0);
  assert.equal(classifyStatement('Interest rates and bitcoin').method,'keyword_match_not_causal_impact');
  assert.throws(()=>validateProfiles([{group:'tech',name:'Fixture',handle:'bad OR from:other'}]));
});
test('X polling uses one bounded batch and stops on access rejection; unauthenticated mode makes no paid reads',async()=>{
  let calls=0;const registry={asOf:'2026-01-15',companies:[],profiles:[{group:'tech',name:'Fixture voice',handle:'fixture_voice',kind:'person'}]};
  const social=createSocialService({now:()=>base,registry,news:async()=>({categories:{}}),fetchJson:async(url,options)=>{calls++;assert.equal(new URL(url).hostname,'api.x.com');assert.equal(new URL(url).searchParams.get('max_results'),'10');assert.equal(options.headers.authorization,'Bearer fixture-token');throw Object.assign(new Error(),{status:401});}});
  await social.poll();assert.equal(calls,0);social.configure({enabled:true,key:'fixture-token'});await social.poll();assert.equal(social.snapshot().status,'authentication_failed');await social.poll();assert.equal(calls,1);assert.ok(!JSON.stringify(social.snapshot()).includes('fixture-token'));
});
test('ranking changes preserve known CEO metadata and leave new companies unconfirmed',()=>{
  const html=Array.from({length:20},(_,i)=>`<div class="company-name">Fixture ${i}</div><div class="company-code">F${i}</div>`).join('');
  const companies=parseCompanyRanking(html,{rankingSource:'https://example.test',companies:[{ticker:'F0',ceo:'Fixture executive',handle:'fixture',kind:'person'}]});
  assert.equal(companies[0].ceo,'Fixture executive');assert.equal(companies[1].kind,'unconfirmed');assert.equal(companies[1].handle,'');assert.throws(()=>parseCompanyRanking('invalid',{companies:[]}));
});
const event=(id='1',closed=false)=>({id,active:!closed,closed,slug:'fixture-event-'+id,title:'Fixture event',volume24hr:100,liquidity:50,markets:[{id:'m'+id,active:!closed,closed,question:'Fixture question',outcomes:'["Yes","No"]',outcomePrices:'["0.4","0.6"]',oneDayPriceChange:0.05}]});
test('prediction prices validate ranges and do not fabricate zero probabilities from missing values',()=>{
  const e=event();e.markets[0].outcomePrices='[null,"bad"]';const rows=normalizePredictionEvents([e,event('2',true)],base);assert.equal(rows.length,1);assert.equal(rows[0].markets[0].outcomes[0].probability,null);assert.equal(rows[0].markets[0].outcomes[1].probability,null);
});
test('watched predictions remain monitored outside the hot list and preserve resolved/closed status',async()=>{
  const urls=[];const get=createPredictionService({now:()=>base,fetchJson:async url=>{urls.push(url);return url.endsWith('/99')?event('99',true):[event()];}});
  get.configure({watch:['99']});const result=await get();assert.equal(result.rows.find(r=>r.id==='99').closed,true);assert.ok(urls.some(url=>url.endsWith('/99')));await get();assert.equal(urls.length,2);assert.throws(()=>get.configure({watch:['../private']}));
});
