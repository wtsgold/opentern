#!/usr/bin/env node
// SPDX-License-Identifier: MIT
import {readFileSync,writeFileSync,mkdirSync,existsSync,copyFileSync,symlinkSync,chmodSync} from 'node:fs';
import {join,resolve,dirname} from 'node:path';import {fileURLToPath} from 'node:url';import {execFileSync} from 'node:child_process';import {createHash} from 'node:crypto';import {adapt} from '../integrations/stock-panels/adapt.mjs';
const repo=resolve(dirname(fileURLToPath(import.meta.url)),'..'),args=process.argv.slice(2),arg=k=>{const i=args.indexOf(k);return i<0?null:args[i+1];};
const application=arg('--application'),source=arg('--source'),data=arg('--data-dir'),archivePython=arg('--python');
if(!['tick-stock-panel','openstock'].includes(application)||!source||!data||!archivePython)throw Error('Use --application tick-stock-panel|openstock --source --data-dir --python [--build] [--mongo]');
const root=join(dirname(resolve(source)),'wantotrading-local'),target=join(resolve(data),'integrations',application),local=join(repo,'integrations/stock-panels'),pin=JSON.parse(readFileSync(join(local,'upstream.json'),'utf8'))[application];
if(execFileSync('git',['-C',source,'rev-parse','HEAD'],{encoding:'utf8'}).trim()!==pin.revision)throw Error('Pinned source revision required');
if(!existsSync(root))execFileSync('git',['-C',source,'worktree','add','--detach',root,pin.revision],{stdio:'inherit'});
if(execFileSync('git',['-C',root,'rev-parse','HEAD'],{encoding:'utf8'}).trim()!==pin.revision)throw Error('Prepared source revision changed');
const hash=p=>createHash('sha256').update(readFileSync(p)).digest('hex');
const inputs=['adapt.mjs',...(application==='openstock'?['MarketWidget.tsx','openstock-market.ts','market-route.ts','market.test.ts','treemap.ts','zh.json']:['research-ui.tsx','native-provider.py','native-provider-test.py'])];
const builder=createHash('sha256').update(readFileSync(fileURLToPath(import.meta.url)));for(const f of inputs)builder.update(readFileSync(join(local,f)));const digest=builder.digest('hex'),receipt=join(root,'wantotrading-build.json');
if(args.includes('--build')){
 const files=adapt(root,application);const env={...process.env,NEXT_TELEMETRY_DISABLED:'1',WANTO_LOCAL_BUILD:'1',NODE_OPTIONS:'--max-old-space-size=3072'};
 if(application==='tick-stock-panel')execFileSync(process.platform==='win32'?'pnpm.cmd':'pnpm',['build'],{cwd:join(root,'frontend'),env,stdio:'inherit',shell:process.platform==='win32'});
 else{if(!existsSync(join(root,'node_modules')))symlinkSync(join(resolve(source),'node_modules'),join(root,'node_modules'),process.platform==='win32'?'junction':'dir');execFileSync(process.execPath,[join(root,'node_modules/next/dist/bin/next'),'build'],{cwd:root,env,stdio:'inherit'});}
 writeFileSync(receipt,JSON.stringify({revision:pin.revision,adapter_sha256:digest,files,sources:Object.fromEntries(files.map(f=>[f,hash(join(root,f))]))}));
}
if(!existsSync(receipt)||JSON.parse(readFileSync(receipt,'utf8')).adapter_sha256!==digest)throw Error('Build is stale: run with --build');
const built=JSON.parse(readFileSync(receipt,'utf8'));if(!built.sources||Object.entries(built.sources).some(([f,sha])=>!existsSync(join(root,f))||hash(join(root,f))!==sha))throw Error('Adapted source changed after building');
mkdirSync(join(target,'bin'),{recursive:true});const node=join(target,'bin',process.platform==='win32'?'node.exe':'node');if(!existsSync(node)||hash(node)!==hash(process.execPath))copyFileSync(process.execPath,node);
if(process.platform!=='win32')chmodSync(node,0o755);if(existsSync(join(dirname(process.execPath),'LICENSE')))copyFileSync(join(dirname(process.execPath),'LICENSE'),join(target,'NODE-LICENSE.txt'));
for(const f of ['server.mjs','tick-runner.py','market-client.mjs'])copyFileSync(join(local,f),join(target,f));copyFileSync(join(root,'LICENSE'),join(target,'LICENSE'));
execFileSync(archivePython,[join(repo,'scripts/archive-stock-source.py'),root,repo,receipt,join(target,'source.zip')]);
const runtime={schema:1,application,state:target,root,node,server:join(target,'server.mjs'),entry_marker:application==='tick-stock-panel'?'frontend/dist/index.html':'.next/BUILD_ID',revision:pin.revision,license:pin.license,files:Object.fromEntries(['server.mjs','tick-runner.py','market-client.mjs'].map(f=>[f,hash(join(target,f))]))};
if(application==='tick-stock-panel'){runtime.python=join(root,'backend/.venv',process.platform==='win32'?'Scripts/python.exe':'bin/python');if(!existsSync(runtime.python))throw Error('Run uv sync --frozen in prepared backend first');}else{runtime.mongo=arg('--mongo');if(!runtime.mongo||!existsSync(runtime.mongo))throw Error('Provide a local MongoDB executable with --mongo');}
writeFileSync(join(target,'runtime.json'),JSON.stringify(runtime,null,2)+'\n');console.log('Installed wantotrading '+application+' in '+target);
