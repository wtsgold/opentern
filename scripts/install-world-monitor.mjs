#!/usr/bin/env node
// Prepare an independently licensed local World Monitor installation. All
// generated assets, dependencies, source archives and browser state stay out
// of the Opentern repository and survive normal Opentern updates.
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, chmodSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:net';
import { createHash } from 'node:crypto';

const repo=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const args=process.argv.slice(2);
const arg=name=>{const at=args.indexOf(name);return at<0?null:args[at+1];};
if (!arg('--source') || !arg('--data-dir')) throw new Error('Usage: node scripts/install-world-monitor.mjs --source <checkout> --data-dir <workspace> [--build]');
const source=resolve(arg('--source'));
const target=join(resolve(arg('--data-dir')),'integrations/world-monitor');
const pin=JSON.parse(readFileSync(join(repo,'integrations/world-monitor/upstream.json'),'utf8'));
const revision=execFileSync('git',['-C',source,'rev-parse','HEAD'],{encoding:'utf8'}).trim();
if (revision!==pin.revision) throw new Error('World Monitor revision does not match the pinned source');
if (parseInt(process.versions.node.split('.')[0])<24) throw new Error('Node.js 24 or newer is required');
if(args.includes('--build')){
  const env={...process.env,VITE_ANALYTICS_ENABLED:'false',VITE_SENTRY_DSN:'',NODE_OPTIONS:'--max-old-space-size=3072'};
  const vite=join(source,'node_modules/vite/bin/vite.js');
  execFileSync(process.execPath,[join(source,'scripts/build-sidecar-handlers.mjs')],{cwd:source,env,stdio:'inherit'});
  execFileSync(process.execPath,[vite,'build'],{cwd:source,env,stdio:'inherit'});
}
for(const path of ['dist/dashboard.html','src-tauri/sidecar/local-api-server.mjs','api/news/v1/[rpc].js']){
  if(!existsSync(join(source,path))) throw new Error('World Monitor has not been built: '+path);
}
mkdirSync(join(target,'bin'),{recursive:true});
const node=join(target,'bin',process.platform==='win32'?'node.exe':'node');
const fileHash=path=>createHash('sha256').update(readFileSync(path)).digest('hex');
if(!existsSync(node) || fileHash(process.execPath)!==fileHash(node)) copyFileSync(process.execPath,node);
if(process.platform!=='win32') chmodSync(node,0o755);
const nodeLicense=join(dirname(process.execPath),'LICENSE');
if(existsSync(nodeLicense)) copyFileSync(nodeLicense,join(target,'NODE-LICENSE.txt'));
copyFileSync(join(repo,'integrations/world-monitor/server.mjs'),join(target,'server.mjs'));
copyFileSync(join(source,'LICENSE'),join(target,'LICENSE'));
// The AGPL application and this local host's complete corresponding source
// are available inside the dashboard, as well as in the original checkout.
const archive=join(target,'worldmonitor-source.zip');
execFileSync('git',['-C',source,'archive','--format=zip','--output='+archive,'--add-file='+join(repo,'integrations/world-monitor/server.mjs'),revision]);
// The integration host is offered separately at /opentern-host-source.
let port;
const old=join(target,'runtime.json');
if(existsSync(old)){try{port=JSON.parse(readFileSync(old,'utf8')).port;}catch{}}
if(!port){const probe=createServer();await new Promise((ok,no)=>{probe.once('error',no);probe.listen(0,'127.0.0.1',ok);});port=probe.address().port;await new Promise(ok=>probe.close(ok));}
const server=join(target,'server.mjs');
const manifest={schema:1,root:source,node,server,port,revision,version:pin.version,license:pin.license,host_sha256:createHash('sha256').update(readFileSync(server)).digest('hex')};
writeFileSync(old,JSON.stringify(manifest,null,2)+'\n');
console.log('Installed World Monitor '+pin.version+' in '+target);
