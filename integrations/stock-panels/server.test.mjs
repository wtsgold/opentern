import {test} from 'node:test';import assert from 'node:assert/strict';import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';import {join,resolve} from 'node:path';import {tmpdir} from 'node:os';import {startHost} from './server.mjs';
import {request} from 'node:http';
test('independent stock hosts require their own session and reject foreign origins',async()=>{
 const previous=process.cwd(),root=mkdtempSync(join(tmpdir(),'wanto-stock-test-'));writeFileSync(join(root,'LICENSE'),'test license');writeFileSync(join(root,'source.zip'),'test source');let a,b;
 try{
  const factory=async()=>async(req,res)=>res.end('own market data');
  a=await startHost({application:'tick-stock-panel',root,state:root},{parentInput:null,handlerFactory:factory});
  b=await startHost({application:'openstock',root,state:root},{parentInput:null,handlerFactory:factory});
  assert.equal((await fetch(a.url+'/dashboard')).status,403);
  const claim=await fetch(a.url+'/dashboard?_opentern_token='+a.token,{redirect:'manual'});assert.equal(claim.status,303);assert.equal(claim.headers.get('location'),'/global-research');const cookie=claim.headers.get('set-cookie');assert.match(cookie,/HttpOnly; SameSite=Strict/);
  assert.equal(await (await fetch(a.url+'/',{headers:{cookie}})).text(),'own market data');
  assert.equal((await fetch(b.url+'/',{headers:{cookie}})).status,403);
  assert.equal((await fetch(a.url+'/',{headers:{cookie,origin:'https://foreign.test'}})).status,403);
  const market='/wanto-market-data',body=JSON.stringify({method:'status'});
  assert.equal((await fetch(a.url+market,{method:'POST',body})).status,403);
  assert.equal((await fetch(a.url+market,{method:'POST',body,headers:{'x-wanto-market-token':a.token,origin:'https://foreign.test'}})).status,403);
  assert.equal((await fetch(a.url+market,{method:'POST',body,headers:{'x-wanto-market-token':b.token}})).status,403);
  assert.equal((await fetch(a.url+'/wanto-license',{headers:{'x-wanto-market-token':a.token}})).status,403);
  assert.equal((await fetch(a.url+market,{method:'POST',body:'{',headers:{'x-wanto-market-token':a.token}})).status,400);
  assert.equal((await fetch(a.url+market,{method:'POST',body:JSON.stringify({method:'exec'}),headers:{'x-wanto-market-token':a.token}})).status,503);
  const badHost=await new Promise((ok,no)=>{const req=request(a.url+'/',{headers:{cookie,host:'foreign.test'}},res=>{res.resume();ok(res.statusCode);});req.on('error',no);req.end();});assert.equal(badHost,403);
  assert.equal(await (await fetch(a.url+'/wanto-license',{headers:{cookie}})).text(),'test license');
 }finally{await a?.close();await b?.close();process.chdir(previous);const path=resolve(root);if(path.startsWith(resolve(tmpdir())+'\\wanto-stock-test-')||path.startsWith(resolve(tmpdir())+'/wanto-stock-test-'))rmSync(path,{recursive:true,force:true});}
});
