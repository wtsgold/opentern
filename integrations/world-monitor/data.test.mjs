// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { tankerSummary, normalizeShipping, normalizeFaa, createTransportService } from './transport.mjs';
import { createTranslator, splitText } from './translation.mjs';
import { createAisMonitor, observationTime } from './ais.mjs';
import { EventEmitter } from 'node:events';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
const now=Date.parse('2026-01-15T12:00:00Z');
test('tanker counts deduplicate fresh tankers, retain unknown speeds and never turn missing coverage into zero',()=>{
  const ships=[{mmsi:'fixture-a',shipType:80,lat:26,lon:56,speed:0,timestamp:now},{mmsi:'fixture-a',shipType:80,lat:26,lon:56,speed:2,timestamp:now-1000},{mmsi:'fixture-b',shipType:89,lat:26,lon:56,timestamp:now},{mmsi:'fixture-c',shipType:70,lat:26,lon:56,speed:0,timestamp:now},{mmsi:'fixture-d',shipType:80,lat:26,lon:56,speed:0,timestamp:now-3600000}];
  const data={dataAvailable:true,snapshot:{snapshotAt:now,tankerReports:ships}};
  const result=tankerSummary(data,now).regions[0];
  assert.equal(result.observed,2);assert.equal(result.slow,1);assert.equal(result.unknownSpeed,1);
  assert.equal(tankerSummary({},now).regions[0].observed,null);
  assert.equal(tankerSummary(data,now+3600000).regions[0].slow,null);
  assert.equal(tankerSummary({dataAvailable:true,snapshot:{snapshotAt:now,tankerReports:[]}},now).available,false);
  assert.equal(tankerSummary(data,now).regions[1].observed,null);
});
test('shipping risk and unavailable AIS counts are not confirmed closure or zero traffic',()=>{
  const result=normalizeShipping({dataset:'worldmonitor-chokepoint-status',source_fetched_at:new Date(now).toISOString(),chokepoints:[{id:'fixture',lat:1,lon:2,status:'red',transit_today_counts_available:false,transit_today_total:0,transit_today_tanker:0}]},now);
  assert.equal(result.rows[0].closureConfirmed,null);assert.equal(result.rows[0].todayTotal,null);assert.equal(result.stale,false);
  assert.equal(normalizeShipping({...result,dataset:'worldmonitor-chokepoint-status',chokepoints:[],source_fetched_at:'2020-01-01'},now).stale,true);
});
test('FAA preserves conditional NOTAM text and event times and excludes expired/future events',()=>{
  const airport={airportId:'ZZZ',airportLongName:'Fixture Airport',latitude:'10',longitude:'20',freeForm:{text:'Closed to a specific aircraft only',updatedAt:'2026-01-14T12:00:00Z',endTime:'2026-01-16T12:00:00Z'},groundStop:{endTime:'2026-01-14T12:00:00Z'},groundDelay:{startTime:'2026-01-16T12:00:00Z'}};
  const result=normalizeFaa([airport],now);assert.equal(result.rows.length,1);assert.equal(result.rows[0].type,'freeForm');assert.match(result.rows[0].reason,/specific aircraft/);assert.equal(result.rows[0].avgDelayMinutes,null);assert.equal(result.rows[0].observedAt,airport.freeForm.updatedAt);
});
test('transport coalesces requests, caches and preserves independent provider failures',async()=>{
  let calls=0;
  const get=createTransportService({now:()=>now,fetchJson:async()=>{calls++;throw new Error('fixture failure');},snapshot:async()=>({}),aviation:async()=>({alerts:[]})});
  const [a,b]=await Promise.all([get(),get()]);assert.equal(a,b);assert.equal(calls,2);assert.equal(a.shipping.available,false);assert.equal(a.faa.available,false);assert.equal(a.tankers.available,false);await get();assert.equal(calls,2);
});
test('translation limits UTF-8 chunks, caches by full language tag and rejects arbitrary inputs',async()=>{
  assert.ok(splitText('中文🚢'.repeat(200)).every(text=>Buffer.byteLength(text)<=480));
  let calls=0;
  const translate=createTranslator({fetchJson:async url=>{calls++;assert.equal(new URL(url).hostname,'api.mymemory.translated.net');return {responseStatus:200,responseData:{translatedText:'fuzzy'},matches:[{id:0,translation:'完整翻译'}]};}});
  assert.equal((await translate({text:'Fixture headline',target:'zh'})).text,'完整翻译');await translate({text:'Fixture headline',target:'zh'});assert.equal(calls,1);
  await translate({text:'Fixture headline',target:'zh-TW'});assert.equal(calls,2);
  await assert.rejects(translate({text:'x',target:'http://invalid.test'}));await assert.rejects(translate({text:'x'.repeat(2001)}));
});
test('translation quota is a persistent cooldown and never a fake translated string',async()=>{
  let calls=0;
  const translate=createTranslator({now:()=>now,fetchJson:async()=>{calls++;return {quotaFinished:true,responseStatus:429,responseData:{translatedText:'LIMIT REACHED'}};}});
  await assert.rejects(translate({text:'Fixture one'}),error=>error.status===429);await assert.rejects(translate({text:'Fixture two'}),error=>error.status===429);assert.equal(calls,1);
});
test('AIS joins static vessel types to fresh positions and clears all observations on disconnect',()=>{
  let socket,subscription;
  const monitor=createAisMonitor({now:()=>now,createSocket:()=>{socket=new EventEmitter();socket.send=text=>subscription=JSON.parse(text);socket.terminate=()=>socket.emit('close');return socket;}});
  monitor.connect('synthetic_fixture_key_only');socket.emit('open');assert.equal(subscription.BoundingBoxes.length,3);assert.equal(monitor.status(),'connected');
  const send=(type,body,time='2026-01-15 12:00:00.123456789 +0000 UTC')=>socket.emit('message',Buffer.from(JSON.stringify({MessageType:type,MetaData:{MMSI:999000001,time_utc:time},Message:{[type]:body}})));
  send('ShipStaticData',{Type:80,Name:'Fixture tanker'});send('PositionReport',{Latitude:26,Longitude:56,Sog:0});
  assert.equal(monitor.snapshot().snapshot.tankerReports.length,1);assert.equal(tankerSummary(monitor.snapshot(),now).regions[0].slow,1);
  assert.equal(observationTime('2026-01-15 12:00:00.123456789 +0000 UTC'),now+123);
  send('PositionReport',{Latitude:26,Longitude:56,Sog:4},'2025-01-15T12:00:00Z');assert.equal(monitor.snapshot().snapshot.tankerReports[0].speed,0);
  monitor.close();assert.equal(monitor.snapshot().dataAvailable,false);assert.equal(monitor.snapshot().snapshot.tankerReports.length,0);
});
test('source archive is valid and identical in western, UTC and eastern timezones', {skip:!process.env.OPENTERN_WORLDMONITOR_ROOT},()=>{
  const fflate=pathToFileURL(process.env.OPENTERN_WORLDMONITOR_ROOT+'/node_modules/fflate/esm/index.mjs').href;
  const options=new URL('./local-build.mjs',import.meta.url).href;
  const script=`import {zipSync,unzipSync} from ${JSON.stringify(fflate)};import {sourceArchiveOptions} from ${JSON.stringify(options)};import {createHash} from 'node:crypto';const bytes=zipSync({'fixture.txt':new TextEncoder().encode('Fixture source 中文')},sourceArchiveOptions());if(new TextDecoder().decode(unzipSync(bytes)['fixture.txt'])!=='Fixture source 中文')throw Error('corrupt');process.stdout.write(createHash('sha256').update(bytes).digest('hex'));`;
  const hashes=['America/Los_Angeles','UTC','Pacific/Auckland'].map(TZ=>execFileSync(process.execPath,['--input-type=module','--eval',script],{env:{...process.env,TZ},encoding:'utf8'}));
  assert.equal(new Set(hashes).size,1);
});
