// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer, request } from 'node:http';
import { startHost, safeFile } from './server.mjs';

test('local host authenticates the view, isolates API tokens and rejects admin and traversal',async()=>{
  const root=mkdtempSync(join(tmpdir(),'opentern-world-monitor-'));
  mkdirSync(join(root,'dist'));writeFileSync(join(root,'dist/dashboard.html'),'<html><head></head><body>世界动态</body></html>');
  writeFileSync(join(root,'private.txt'),'must never be served');writeFileSync(join(root,'dist/app.js'),'let ready=true;');
  let apiHeaders;
  const apiFactory=async()=>{
    const server=createServer((req,res)=>{apiHeaders=req.headers;res.writeHead(200,{'content-type':'application/json'});res.end('{"items":[{"title":"Fixture"}]}');});
    return {start:async()=>{await new Promise(ok=>server.listen(0,'127.0.0.1',ok));return {port:server.address().port};},close:async()=>{server.closeAllConnections();await new Promise(ok=>server.close(ok));}};
  };
  const host=await startHost({root,state:root,parentInput:null,apiFactory,fetchJson:async()=>({responseStatus:200,responseData:{translatedText:'测试'}})});
  try {
    assert.equal((await fetch(host.url+'/dashboard')).status,403);
    assert.equal((await fetch(host.url+'/opentern-api/transport')).status,403);
    assert.equal((await fetch(host.url+'/opentern-api/translate',{method:'POST',body:'{}'})).status,403);
    assert.equal((await fetch(host.url+'/opentern-api/ais-key',{method:'POST',body:'{}'})).status,403);
    for(const path of ['ships','whales','social','polymarket'])assert.equal((await fetch(host.url+'/opentern-api/'+path)).status,403);
    const claim=await fetch(host.url+'/dashboard?_opentern_token='+host.token,{redirect:'manual'});
    assert.equal(claim.status,303);assert.equal(claim.headers.get('location'),'/dashboard');
    const cookie=claim.headers.get('set-cookie').split(';')[0];
    assert.ok(claim.headers.get('set-cookie').includes('HttpOnly'));
    const auth={headers:{cookie}};
    const post=(path,data)=>fetch(host.url+'/opentern-api/'+path,{method:'POST',headers:{cookie,'content-type':'application/json'},body:JSON.stringify(data)});
    assert.equal((await post('social',{enabled:true})).status,400);
    assert.equal((await post('social',{enabled:true,key:'fixture_only_not_a_real_key',profiles:[]})).status,200);
    const stop=await post('social',{enabled:false});assert.equal(stop.status,200);assert.equal((await stop.text()).includes('fixture_only'),false);
    assert.equal((await post('whales',{enabled:false,key:'invalid key'})).status,400);
    assert.equal((await post('ships',{enabled:true,minMinutes:0,radiusM:250})).status,400);
    assert.equal((await post('polymarket',{watch:['https://evil.test']})).status,400);
    assert.equal((await fetch(host.url+'/opentern-panel-titles',auth)).status,200);
    const dashboard=await (await fetch(host.url+'/dashboard',auth)).text();assert.match(dashboard,/ot-finance-default-v1/);assert.match(dashboard,/worldmonitor-variant/);
    const translated=await fetch(host.url+'/opentern-api/translate',{method:'POST',headers:{cookie,'content-type':'application/json'},body:JSON.stringify({text:'Fixture title',target:'zh'})});assert.equal(translated.status,200);assert.equal((await translated.json()).text,'测试');
    assert.equal((await fetch(host.url+'/opentern-api/translate',{method:'POST',headers:{cookie,'content-type':'application/json'},body:'x'.repeat(9000)})).status,413);
    assert.equal((await fetch(host.url+'/opentern-api/translate',{method:'POST',headers:{cookie,'content-type':'application/json'},body:'[]'})).status,400);
    assert.equal((await fetch(host.url+'/opentern-addon.mjs',auth)).status,200);
    assert.equal((await fetch(host.url+'/opentern-api/ais-key',{method:'POST',headers:{cookie,'content-type':'application/json'},body:'{"key":"invalid"}'})).status,400);
    assert.match(await (await fetch(host.url+'/dashboard',auth)).text(),/世界动态/);
    assert.equal((await fetch(host.url+'/dashboard',{headers:{cookie,origin:'https://example.test'}})).status,403);
    assert.equal((await fetch(host.url+'/api/local-env-update',{...auth,method:'POST',body:'{}'})).status,403);
    const data=await (await fetch(host.url+'/api/news/v1/list-news',auth)).json();assert.equal(data.items.length,1);
    assert.equal((await fetch(host.url+'/api/bootstrap',{headers:{'x-opentern-world-monitor':host.token}})).status,200);
    assert.match(apiHeaders['x-worldmonitor-local-token'],/^[a-f0-9]{64}$/);
    assert.notEqual(apiHeaders['x-worldmonitor-local-token'],host.token);
    assert.equal(apiHeaders.cookie,undefined);
    assert.equal(safeFile(join(root,'dist'),'/../private.txt'),null);
    assert.equal(safeFile(join(root,'dist'),'/%2e%2e/private.txt'),null);
    assert.equal(safeFile(join(root,'dist'),'/..\\private.txt'),null);
    assert.equal(safeFile(join(root,'dist'),'/bad%ff'),null);
    const invalidHost=await new Promise((ok,no)=>{const req=request(host.url+'/dashboard',{headers:{host:'evil.test',cookie}},r=>{r.resume();ok(r.statusCode);});req.on('error',no);req.end();});
    assert.equal(invalidHost,403);
  } finally {await host.close();rmSync(root,{recursive:true,force:true});}
  await assert.rejects(fetch(host.url+'/dashboard'));
});
