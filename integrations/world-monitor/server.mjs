// SPDX-License-Identifier: AGPL-3.0-only
// Local web host for the independently licensed World Monitor application.
// The native Opentern host communicates with it through HTTP only.
import { createServer, request as httpRequest } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createReadStream, existsSync, readFileSync, writeFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, extname, isAbsolute, join, relative, resolve } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { pipeline } from 'node:stream/promises';

const MIME = { '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.mjs':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8', '.json':'application/json', '.svg':'image/svg+xml', '.png':'image/png', '.jpg':'image/jpeg', '.webp':'image/webp', '.ico':'image/x-icon', '.woff2':'font/woff2', '.woff':'font/woff', '.ttf':'font/ttf', '.wasm':'application/wasm', '.zip':'application/zip', '.txt':'text/plain; charset=utf-8' };

export function safeFile(root, pathname) {
  let decoded;
  try { decoded = decodeURIComponent(pathname); } catch { return null; }
  if (decoded.includes('\0') || decoded.includes('\\') || decoded.split('/').includes('..')) return null;
  const full = resolve(root, '.' + decoded);
  const rel = relative(root, full);
  if (rel.startsWith('..') || isAbsolute(rel)) return null;
  if (!existsSync(full)) return null;
  const real = realpathSync(full);
  const realRel = relative(root, real);
  if (realRel.startsWith('..') || isAbsolute(realRel) || !statSync(real).isFile()) return null;
  return real;
}

function sameToken(left, right) {
  return typeof left === 'string' && /^[a-f0-9]{64}$/.test(left) && left.length === right.length && timingSafeEqual(Buffer.from(left), Buffer.from(right));
}

export async function startHost({root, state, port = 0, parentInput = process.stdin, apiFactory}) {
  const token = randomBytes(32).toString('hex');
  const apiToken = randomBytes(32).toString('hex');
  const signingKey=join(state,'session-secret');
  if(!existsSync(signingKey)) writeFileSync(signingKey,randomBytes(32).toString('hex'),{mode:0o600,flag:'wx'});
  process.env.WM_SESSION_SECRET=readFileSync(signingKey,'utf8');
  process.env.LOCAL_API_TOKEN = apiToken;
  process.env.MCP_TELEMETRY = 'false';
  process.env.USAGE_TELEMETRY = 'false';
  const createLocalApiServer = apiFactory ?? (await import(pathToFileURL(join(root,'src-tauri/sidecar/local-api-server.mjs')).href)).createLocalApiServer;
  const api = await createLocalApiServer({port:0, resourceDir:root, dataDir:state, cloudFallback:true, logger:{log(){},warn(){},error(){}}});
  const {port: apiPort} = await api.start();
  const dist = realpathSync(join(root,'dist'));
  let ownOrigin = '';
  const fail = (res, status, text) => { if (!res.headersSent) res.writeHead(status, {'content-type':'text/plain; charset=utf-8','cache-control':'no-store'}); res.end(text); };
  const host = createServer(async (req,res) => {
    try {
      if (req.headers.host !== new URL(ownOrigin).host) return fail(res,403,'Invalid host');
      if (req.headers.origin && req.headers.origin !== ownOrigin) return fail(res,403,'Invalid origin');
      const url = new URL(req.url,ownOrigin);
      const claim = url.searchParams.get('_opentern_token');
      if (claim && sameToken(claim,token)) {
        url.searchParams.delete('_opentern_token');
        res.writeHead(303, {'location':url.pathname+url.search,'set-cookie':`opentern_world_monitor=${token}; HttpOnly; SameSite=Strict; Path=/`,'cache-control':'no-store','referrer-policy':'no-referrer'});
        return res.end();
      }
      const cookie = (req.headers.cookie ?? '').split(';').map(s=>s.trim()).find(s=>s.startsWith('opentern_world_monitor='))?.slice(23);
      if (!sameToken(cookie,token) && !sameToken(req.headers['x-opentern-world-monitor'],token)) return fail(res,403,'Open World Monitor from Opentern');
      res.setHeader('referrer-policy','no-referrer');
      res.setHeader('x-content-type-options','nosniff');
      if (url.pathname.startsWith('/api/')) {
        if (/^\/api\/(local-|selfhost-key|register-interest)/.test(url.pathname)) return fail(res,403,'Local administration is not exposed by this host');
        if (!['GET','HEAD','POST','OPTIONS'].includes(req.method)) return fail(res,405,'Method not allowed');
        const length = Number(req.headers['content-length'] || 0);
        if (!Number.isFinite(length) || length > 2*1024*1024 || req.headers['transfer-encoding']) return fail(res,413,'Request too large');
        const headers = {'x-worldmonitor-local-token':apiToken};
        for (const name of ['accept','content-type','content-length','authorization','x-worldmonitor-key']) if (req.headers[name]) headers[name]=req.headers[name];
        const browserCookies=(req.headers.cookie ?? '').split(';').map(s=>s.trim()).filter(s=>['wm-session=','__Host-wm-pro-key=','__Host-wm-widget-key='].some(prefix=>s.startsWith(prefix)));
        if(browserCookies.length) headers.cookie=browserCookies.join('; ');
        const proxy = httpRequest({hostname:'127.0.0.1',port:apiPort,path:url.pathname+url.search,method:req.method,headers,timeout:30000}, upstream=>{
          const out = {'cache-control':'no-store','referrer-policy':'no-referrer'};
          for (const name of ['content-type','content-length']) if(upstream.headers[name]) out[name]=upstream.headers[name];
          if(upstream.headers['set-cookie']) out['set-cookie']=upstream.headers['set-cookie'];
          res.writeHead(upstream.statusCode || 502,out);
          upstream.pipe(res);
        });
        proxy.on('timeout',()=>proxy.destroy(new Error('API timeout')));
        proxy.on('error',()=>fail(res,502,'World Monitor data service unavailable'));
        res.on('close',()=>proxy.destroy());
        req.pipe(proxy);
        return;
      }
      if (!['GET','HEAD'].includes(req.method)) return fail(res,405,'Method not allowed');
      if (url.pathname === '/opentern-source') {
        const source = join(state,'worldmonitor-source.zip');
        if (!existsSync(source)) return fail(res,404,'Source archive not installed');
        res.writeHead(200,{'content-type':'application/zip','content-disposition':'attachment; filename="worldmonitor-source.zip"'});
        return req.method === 'HEAD' ? res.end() : await pipeline(createReadStream(source),res);
      }
      if (url.pathname === '/opentern-host-source') {
        res.writeHead(200,{'content-type':'text/plain; charset=utf-8'});
        return res.end(readFileSync(fileURLToPath(import.meta.url)));
      }
      const path = ['/','/dashboard'].includes(url.pathname) ? '/dashboard.html' : url.pathname;
      const file = safeFile(dist,path);
      if (!file) return fail(res,404,'Not found');
      if(extname(file)==='.html') {
        // Public bootstrap fetches intentionally omit cookies. Authenticate
        // same-origin fetches explicitly, never adding the token to remote
        // data providers, article links or redirects.
        const script=`(()=>{const original=window.fetch.bind(window),origin=location.origin,token=${JSON.stringify(token)};window.fetch=(input,init)=>{const url=new URL(input instanceof Request?input.url:String(input),location.href);if(url.origin!==origin)return original(input,init);const headers=new Headers(init?.headers ?? (input instanceof Request?input.headers:undefined));headers.set('x-opentern-world-monitor',token);return original(input,{...init,headers});};})();`;
        const html=readFileSync(file,'utf8').replace('<head>','<head><script nonce="wm-static-bootstrap">'+script+'</script>');
        res.writeHead(200,{'content-type':'text/html; charset=utf-8','cache-control':'no-store'});
        return res.end(req.method==='HEAD'?'':html);
      }
      res.writeHead(200,{'content-type':MIME[extname(file)] || 'application/octet-stream','content-length':statSync(file).size,'cache-control':path.startsWith('/assets/')?'public, max-age=31536000, immutable':'no-cache'});
      if(req.method === 'HEAD') return res.end();
      await pipeline(createReadStream(file),res);
    } catch { fail(res,500,'World Monitor local host error'); }
  });
  host.requestTimeout=35000;
  host.headersTimeout=10000;
  host.maxConnections=64;
  await new Promise((ok,no)=>{host.once('error',no);host.listen(port,'127.0.0.1',ok);});
  ownOrigin=`http://127.0.0.1:${host.address().port}`;
  let closed=false;
  const close=async()=>{if(closed)return;closed=true;host.closeAllConnections();await new Promise(ok=>host.close(ok));await api.close();};
  if (parentInput) {
    const finish=()=>{close().finally(()=>process.exit(0));setTimeout(()=>process.exit(0),1500).unref();};
    parentInput.resume(); parentInput.once('end',finish); parentInput.once('data',finish);
  }
  return {url:ownOrigin,token,close};
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log=(...args)=>console.error(...args);
  console.info=console.log;
  try {
    const config=JSON.parse(readFileSync(process.argv[2],'utf8'));
    const host=await startHost({root:config.root,state:dirname(process.argv[2]),port:config.port || 0});
    process.stdout.write(JSON.stringify({url:host.url,token:host.token})+'\n');
  } catch { process.stderr.write('World Monitor local startup failed\n'); process.exitCode=1; }
}
