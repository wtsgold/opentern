#!/usr/bin/env node
// SPDX-License-Identifier: MIT
import {readFileSync,writeFileSync,mkdirSync,copyFileSync,existsSync,symlinkSync,chmodSync} from 'node:fs';import {join,dirname,resolve} from 'node:path';import {fileURLToPath} from 'node:url';import {execFileSync} from 'node:child_process';import {createHash} from 'node:crypto';import {createServer} from 'node:net';
import {prepareRoutes} from '../integrations/osiris/prepare-routes.mjs';
const repo=resolve(dirname(fileURLToPath(import.meta.url)),'..'),args=process.argv.slice(2),arg=k=>{const i=args.indexOf(k);return i<0?null:args[i+1];};
if(!arg('--source')||!arg('--data-dir'))throw Error('Usage: --source <checkout> --data-dir <workspace> [--build]');
if(parseInt(process.versions.node)<24)throw Error('Node.js 24+ required');
const source=resolve(arg('--source')),root=join(dirname(source),'opentern-local'),target=join(resolve(arg('--data-dir')),'integrations/osiris'),local=join(repo,'integrations/osiris'),pin=JSON.parse(readFileSync(join(local,'upstream.json'),'utf8'));
const adapterDigest=createHash('sha256').update(readFileSync(fileURLToPath(import.meta.url))).update(readFileSync(join(local,'prepare-routes.mjs'))).digest('hex');
if(execFileSync('git',['-C',source,'rev-parse','HEAD'],{encoding:'utf8'}).trim()!==pin.revision)throw Error('Pinned OSIRIS source required');
if(!existsSync(root))execFileSync('git',['-C',source,'worktree','add','--detach',root,pin.revision],{stdio:'inherit'});
if(execFileSync('git',['-C',root,'rev-parse','HEAD'],{encoding:'utf8'}).trim()!==pin.revision)throw Error('Prepared OSIRIS revision changed');
if(args.includes('--build')){
 const original=path=>execFileSync('git',['-C',source,'show','HEAD:'+path],{encoding:'utf8'});
 let config=original('next.config.ts');config=config.replace("output: process.env.VERCEL ? undefined : 'standalone',","output: undefined,\n  async rewrites(){return [{source:'/dashboard',destination:'/'}];},");writeFileSync(join(root,'next.config.ts'),config);
 let layout=original('src/app/layout.tsx').replaceAll('OSIRIS','wantotrading').replace('https://osirisai.live','https://github.com/wtsgold/wantotrading').replace('<body className="antialiased">','<body className="antialiased">\n<script type="module" src="/opentern-addon.mjs" />');writeFileSync(join(root,'src/app/layout.tsx'),layout);
 const map=original('src/components/OsirisMap.tsx').replace('const styleUrl = `${origin}/api/basemap/style`;','const styleUrl = \'https://tiles.openfreemap.org/styles/dark\';');writeFileSync(join(root,'src/components/OsirisMap.tsx'),map);
 let page=original('src/app/page.tsx').replace("const OsirisMap = dynamic(() => import('@/components/OsirisMap'), { ssr: false });","const OsirisMap = dynamic(() => Promise.resolve(LocalOsirisMap), { ssr: false });").replace("import dynamic from 'next/dynamic';","import dynamic from 'next/dynamic';\nimport LocalOsirisMap from '@/components/OsirisMap';");if(!page.includes('Promise.resolve(LocalOsirisMap)')||!page.includes("import LocalOsirisMap"))throw Error('Pinned OSIRIS map import changed');
 page=page.replace('const [mapReady, setMapReady] = useState(false);',`const [mapReady, setMapReady] = useState(false);
  const localMapGate=useRef<Promise<void>|null>(null),releaseLocalMap=useRef<(()=>void)|null>(null);
  if(!localMapGate.current)localMapGate.current=new Promise<void>(resolve=>{releaseLocalMap.current=resolve;});
  useEffect(()=>{if(mapReady)releaseLocalMap.current?.();},[mapReady]);
  useEffect(()=>{document.documentElement.dataset.wantoIntelReady='1';window.dispatchEvent(new Event('wantotrading:intel-ready'));},[]);`)
 .replace("if (skipWhenHidden && typeof document !== 'undefined' && document.hidden) return false;","if (skipWhenHidden && typeof document !== 'undefined' && document.hidden) return false;\n    await localMapGate.current;")
 .replace('if (!activeLayers.cctv) return;','if (!mapReady || !activeLayers.cctv) return;').replace('}, [activeLayers.cctv]);','}, [activeLayers.cctv,mapReady]);');
 if(!page.includes('await localMapGate.current;'))throw Error('Pinned OSIRIS feed gate changed');
 const geoStart=page.indexOf('    // Once the user interacts, a late IP-location response');
 const geoEnd=page.indexOf('\n  }, []);',geoStart);
 if(geoStart<0||geoEnd<geoStart)throw Error('Pinned automatic city zoom changed');
 page=page.slice(0,geoStart)+'    // Local intelligence opens on the globe. Fly only after an explicit user action.\n'+page.slice(geoEnd);
 page=page.replaceAll('OSIRIS','wantotrading').replace('text-4xl md:text-5xl font-bold tracking-[0.5em]','text-2xl md:text-4xl font-bold tracking-[0.1em]').replace('tracking-[0.4em] text-[#D4AF37]','tracking-[0.08em] text-[#D4AF37]');
 writeFileSync(join(root,'src/app/page.tsx'),page);
 const middleware=original('src/middleware.ts');writeFileSync(join(root,'src/middleware.ts'),"import {NextResponse} from 'next/server';\nexport function middleware(){return NextResponse.next();}\n"+middleware.slice(middleware.indexOf('export const config =')));
 if(!existsSync(join(root,'node_modules'))){if(existsSync(join(source,'node_modules')))symlinkSync(join(source,'node_modules'),join(root,'node_modules'),process.platform==='win32'?'junction':'dir');else execFileSync(process.platform==='win32'?'npm.cmd':'npm',['ci','--ignore-scripts','--no-audit','--no-fund'],{cwd:root,stdio:'inherit',shell:process.platform==='win32'});}
 const env={...process.env,NEXT_TELEMETRY_DISABLED:'1',NODE_OPTIONS:'--max-old-space-size=4096',SHARED_SEARCH_URL:'off'};
 console.log('Separated route helpers:',prepareRoutes(root));
 execFileSync(process.execPath,[join(root,'tools/prepare-map-worker.mjs')],{cwd:root,env,stdio:'inherit'});
 execFileSync(process.execPath,[join(root,'node_modules/next/dist/bin/next'),'build','--webpack'],{cwd:root,env,stdio:'inherit'});
 writeFileSync(join(root,'opentern-build.json'),JSON.stringify({revision:pin.revision,adapter_sha256:adapterDigest}));
}
if(!existsSync(join(root,'.next/BUILD_ID')))throw Error('Build OSIRIS first using --build');
if(!existsSync(join(root,'opentern-build.json'))||JSON.parse(readFileSync(join(root,'opentern-build.json'),'utf8')).adapter_sha256!==adapterDigest)throw Error('OSIRIS build is stale; run this installer with --build');
mkdirSync(join(target,'bin'),{recursive:true});const node=join(target,'bin',process.platform==='win32'?'node.exe':'node'),hash=p=>createHash('sha256').update(readFileSync(p)).digest('hex');if(!existsSync(node)||hash(node)!==hash(process.execPath))copyFileSync(process.execPath,node);
if(process.platform!=='win32')chmodSync(node,0o755);
if(existsSync(join(dirname(process.execPath),'LICENSE')))copyFileSync(join(dirname(process.execPath),'LICENSE'),join(target,'NODE-LICENSE.txt'));
const files=['server.mjs','addon.mjs','locale.mjs','upstream.json'];for(const file of files)copyFileSync(join(local,file),join(target,file));copyFileSync(join(root,'LICENSE'),join(target,'LICENSE'));
let port;try{port=JSON.parse(readFileSync(join(target,'runtime.json'),'utf8')).port;}catch{}if(!port){const probe=createServer();await new Promise(ok=>probe.listen(0,'127.0.0.1',ok));port=probe.address().port;await new Promise(ok=>probe.close(ok));}
writeFileSync(join(target,'runtime.json'),JSON.stringify({schema:1,application:'osiris',checkout:source,entry_marker:'.next/BUILD_ID',root,node,server:join(target,'server.mjs'),port,revision:pin.revision,license:pin.license,files:Object.fromEntries(files.map(f=>[f,hash(join(target,f))]))},null,2)+'\n');console.log('Installed local OSIRIS in '+target);
