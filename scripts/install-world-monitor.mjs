#!/usr/bin/env node
// Prepare an independently licensed local World Monitor installation. All
// generated assets, dependencies, source archives and browser state stay out
// of the Opentern repository and survive normal Opentern updates.
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, chmodSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:net';
import { createHash } from 'node:crypto';
import { buildLocalDashboard, adaptSource, ADAPTED_PATHS, EXTRA_SOURCES, sourceArchiveOptions } from '../integrations/world-monitor/local-build.mjs';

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
  execFileSync(process.execPath,[join(source,'scripts/build-sidecar-handlers.mjs')],{cwd:source,env,stdio:'inherit'});
  Object.assign(process.env,env);
  await buildLocalDashboard(source);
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
const integrationFiles=['server.mjs','transport.mjs','translation.mjs','ais.mjs','addon.mjs','addon.css','local-build.mjs','ships.mjs','whales.mjs','social.mjs','voices.json','polymarket.mjs','ui.mjs','market-panels.mjs','map-ships.mjs','monitor-panel.ts','market-news.mjs','panel-titles.mjs','panel-titles.json','read-state.mjs','open-ais.mjs'];
for(const file of integrationFiles) copyFileSync(join(repo,'integrations/world-monitor',file),join(target,file));
copyFileSync(join(source,'LICENSE'),join(target,'LICENSE'));
// The AGPL application and this local host's complete corresponding source
// are available inside the dashboard, as well as in the original checkout.
const archive=join(target,'worldmonitor-source.zip');
execFileSync('git',['-C',source,'archive','--format=zip','--output='+archive,revision]);
// Replace transformed source entries, not just a patch or minified bundle, so
// this archive is the complete source of the application the user is running.
const {unzipSync,zipSync}=await import(pathToFileURL(join(source,'node_modules/fflate/esm/index.mjs')).href);
const entries=unzipSync(readFileSync(archive));
const adaptedFile=join(source,'dist/opentern-adapted-sources.json');
if(!existsSync(adaptedFile))throw new Error('Run this installer with --build once to create the local dashboard');
const adapted=JSON.parse(readFileSync(adaptedFile,'utf8'));
for(const path of ADAPTED_PATHS){
  const expected=adaptSource(path,readFileSync(join(source,path),'utf8').replaceAll('\r\n','\n'));
  if(adapted[path]!==expected)throw new Error('Dashboard build is stale; run with --build');
  entries[path]=Buffer.from(expected);
}
for(const [path,file] of Object.entries(EXTRA_SOURCES)){
  const expected=readFileSync(join(repo,'integrations/world-monitor',file),'utf8');
  if(adapted[path]!==expected)throw new Error('Dashboard local component is stale; run with --build');
  entries[path]=Buffer.from(expected);
}
for(const file of integrationFiles)entries['opentern-integration/'+file]=readFileSync(join(repo,'integrations/world-monitor',file));
entries['opentern-integration/install-world-monitor.mjs']=readFileSync(fileURLToPath(import.meta.url));
entries['opentern-integration/README.md']=readFileSync(join(repo,'integrations/world-monitor/README.md'));
writeFileSync(archive,zipSync(entries,sourceArchiveOptions()));
// The integration host is offered separately at /opentern-host-source.
let port;
const old=join(target,'runtime.json');
if(existsSync(old)){try{port=JSON.parse(readFileSync(old,'utf8')).port;}catch{}}
if(!port){const probe=createServer();await new Promise((ok,no)=>{probe.once('error',no);probe.listen(0,'127.0.0.1',ok);});port=probe.address().port;await new Promise(ok=>probe.close(ok));}
const server=join(target,'server.mjs');
const manifest={schema:1,root:source,node,server,port,revision,version:pin.version,license:pin.license,local_dashboard:1,host_sha256:createHash('sha256').update(readFileSync(server)).digest('hex'),files:Object.fromEntries(integrationFiles.map(file=>[file,fileHash(join(target,file))]))};
writeFileSync(old,JSON.stringify(manifest,null,2)+'\n');
console.log('Installed World Monitor '+pin.version+' in '+target);
