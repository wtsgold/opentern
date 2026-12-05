// SPDX-License-Identifier: MIT
import test from 'node:test';import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';import {PassThrough,Writable} from 'node:stream';
import {createMarketClient} from './market-client.mjs';
function fixture(){const queries=[],spawns=[];let child;
 const spawnWorker=(binary,args,options)=>{spawns.push({binary,args,options});child=new EventEmitter();child.exitCode=null;child.stdout=new PassThrough();child.stderr=new PassThrough();child.stdin=new Writable({write(chunk,_,done){queries.push(JSON.parse(String(chunk)));done();},final(done){done();queueMicrotask(()=>{child.exitCode=0;child.emit('exit',0);});}});child.kill=()=>{child.exitCode=0;child.emit('exit',0);};return child;};
 return {client:createMarketClient('/app/native','/cache/research',{spawnWorker}),queries,spawns,reply(record){child.stdout.write(JSON.stringify(record)+'\n');}};
}
test('research is lazy, bounded to market calls, and correlates concurrent replies',async()=>{
 const f=fixture();assert.equal(f.spawns.length,0);await assert.rejects(f.client.call({method:'exec'}));assert.equal(f.spawns.length,0);
 const first=f.client.call({method:'bars',symbol:'BINANCE:NEARUSDT'}),second=f.client.call({method:'status'});
 assert.equal(f.spawns.length,1);assert.deepEqual(f.spawns[0].args,['--market-data-worker','/cache/research']);assert.equal(f.spawns[0].options.windowsHide,true);
 f.reply({id:f.queries[1].id,ok:true,data:{market:'second'}});f.reply({id:f.queries[0].id,ok:true,data:{bars:[{close:3.1}]}});
 assert.equal((await first).bars[0].close,3.1);assert.equal((await second).market,'second');await f.client.close();
 await assert.rejects(f.client.call({method:'status'}));
});
test('provider failures stay failures and shutdown rejects waiting requests',async()=>{
 const f=fixture(),request=f.client.call({method:'depth',symbol:'NASDAQ:AAPL'});
 const checked=assert.rejects(request,/not provided/);f.reply({id:f.queries[0].id,ok:false,error:'not provided'});await checked;
 const waiting=f.client.call({method:'bars'}),ended=assert.rejects(waiting,/关闭/);await f.client.close();await ended;
});
test('excess pending work is rejected instead of growing without bounds',async()=>{
 const f=fixture(),requests=Array.from({length:12},()=>f.client.call({method:'status'})),settled=Promise.allSettled(requests);
 await assert.rejects(f.client.call({method:'status'}),/繁忙/);await f.client.close();assert.equal((await settled).filter(r=>r.status==='rejected').length,12);
});
test('US searches exclude foreign listings and unsupported symbols cannot inherit US metadata',async()=>{
 const f=fixture();
 for(const symbol of ['YAHOO:0700.HK','VOD.L','XETR:SAP','YAHOO:SAP.DE','FX:EURUSD','BTC-USD'])await assert.rejects(f.client.call({method:'bars',symbol}),/支持范围/);
 assert.equal(f.spawns.length,0);
 const result=f.client.call({method:'search',market:'us',query:'example'});
 f.reply({id:f.queries[0].id,ok:true,data:{symbols:[{id:'NYSE:BABA'},{id:'NASDAQ:AAPL'},{id:'YAHOO:9988.HK'},{id:'NSE:RELIANCE'}]}});
 assert.deepEqual((await result).symbols.map(s=>s.id),['NYSE:BABA','NASDAQ:AAPL']);await f.client.close();
});
