import test from 'node:test';import assert from 'node:assert/strict';import {startHost} from './server.mjs';
test('OSIRIS host authenticates all resources, confines origin and does not expose admin tools',async()=>{
 const host=await startHost({root:'.',parentInput:null,handlerFactory:async()=>((req,res)=>res.end('local fixture'))});try{
  assert.equal((await fetch(host.url+'/dashboard')).status,403);
  const claim=await fetch(host.url+'/dashboard?_opentern_token='+host.token,{redirect:'manual'});assert.equal(claim.status,303);const cookie=claim.headers.get('set-cookie').split(';')[0];assert.match(claim.headers.get('set-cookie'),/HttpOnly; SameSite=Strict/);
  const auth={headers:{cookie}};assert.equal(await(await fetch(host.url+'/dashboard',auth)).text(),'local fixture');assert.equal((await fetch(host.url+'/opentern-addon.mjs',auth)).status,200);assert.equal((await fetch(host.url+'/api/scanner',auth)).status,403);assert.equal((await fetch(host.url+'/api/github-webhook',auth)).status,403);assert.equal((await fetch(host.url+'/api/flights',{headers:{cookie,origin:'https://example.test'}})).status,403);assert.deepEqual(await(await fetch(host.url+'/opentern-health',auth)).json(),{application:'osiris',local:true});
 }finally{await host.close();}
});
