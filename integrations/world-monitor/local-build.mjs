// SPDX-License-Identifier: AGPL-3.0-only
// Build-time adaptations of the pinned upstream, without modifying its checkout.
import { readFileSync, writeFileSync, existsSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
const localRoot=dirname(fileURLToPath(import.meta.url));
export const EXTRA_SOURCES={'src/components/OpenternMonitorPanel.ts':'monitor-panel.ts'};

// ZIP stores local DOS calendar fields. Construct those fixed fields locally,
// rather than converting UTC midnight into the previous year in western zones.
export const sourceArchiveOptions = () => ({level:6,mtime:new Date(1980,0,1,0,0,0)});

export function adaptSource(path, source) {
  const replace = (before, after) => {
    if (!source.includes(before)) throw new Error('Pinned World Monitor source changed: ' + path);
    source = source.replace(before, after);
  };
  if (path === 'src/main.ts') {
    replace("navigator.serviceWorker.register('/sw.js', { scope: '/' })", "Promise.reject(new Error('Service worker disabled in the local host'))");
    replace("const app = new App('app');", `const app = new App('app');
    // The local extension receives only map data setters, never a native bridge.
    window.addEventListener('opentern:transport-data', (event) => {
      const detail = (event as CustomEvent).detail;
      const map = Reflect.get(app, 'state')?.map;
      if (!map || !detail) return;
      if (detail.chokepoints) map.setChokepointData(detail.chokepoints);
      if (detail.airports) map.setFlightDelays(detail.airports);
    });
    window.addEventListener('opentern:transport-focus', (event) => {
      const { lat, lon } = (event as CustomEvent).detail ?? {};
      if (Number.isFinite(lat) && Number.isFinite(lon)) Reflect.get(app, 'state')?.map?.setCenter(lat, lon, 5);
    });
    window.addEventListener('opentern:map-project', (event) => {
      const detail=(event as CustomEvent).detail;
      const map=Reflect.get(app,'state')?.map;
      if(!map || !Array.isArray(detail?.points))return;
      const rect=map.getViewportRect();
      detail.bounds={left:rect.left,top:rect.top,width:rect.width,height:rect.height};
      detail.result=detail.points.slice(0,2000).map((point:{lat:number;lon:number})=>Number.isFinite(point.lat)&&Number.isFinite(point.lon)?map.projectToClient(point.lat,point.lon):null);
    });`);
  }
  if (path === 'src/config/map-layer-definitions.ts') {
    replace('return (VARIANT_LAYER_ORDER[variant] ?? VARIANT_LAYER_ORDER.full)\n    .filter(k => !isSunsetLayer(k));', `return [...new Set<keyof MapLayers>(['waterways', 'flights', 'ais', ...(VARIANT_LAYER_ORDER[variant] ?? VARIANT_LAYER_ORDER.full)])]
    .filter(k => !isSunsetLayer(k) && LAYER_REGISTRY[k].premium !== 'locked');`);
  }
  if (path === 'src/services/clerk.ts') {
    replace('return import.meta.env.VITE_CLERK_PUBLISHABLE_KEY;', 'return undefined; // Local fork has no hosted account workflow.');
  }
  if(path==='src/services/tab-focus.ts')replace('return hasTabFocusForAccount();','void hasTabFocusForAccount; return true; // Local personal filters only; no hosted team/data entitlement.');
  if (path === 'src/App.ts') {
    replace('showProBanner(this.state.container);', 'void showProBanner; // No subscription promotion in the local dashboard.');
    replace("srH1.textContent = t('shell.documentTitle');", "srH1.textContent = t('shell.documentTitle').replace('World Monitor','wantotrading');");
  }
  if (path === 'src/config/panels.ts') {
    replace('export const ALL_PANELS: Record<string, PanelConfig> = {', `export const ALL_PANELS: Record<string, PanelConfig> = {
      'local-whales':{name:'Whale flows',enabled:true,priority:1},
      'local-social':{name:'Market voices',enabled:true,priority:1},
      'local-polymarket':{name:'Polymarket events',enabled:true,priority:1},`);
    replace("(VARIANT_DEFAULTS[SITE_VARIANT] ?? VARIANT_DEFAULTS['full'] ?? []).map(key =>", `(VARIANT_DEFAULTS[SITE_VARIANT] ?? VARIANT_DEFAULTS['full'] ?? []).filter(key => !['stock-analysis','stock-backtest','daily-market-brief','market-implications','deduction','chat-analyst','wsb-ticker-scanner','latest-brief','regional-intelligence','trade-policy','global-procurement'].includes(key) && getEffectivePanelConfig(key, SITE_VARIANT)?.premium !== 'locked').map(key =>`);
    replace("(VARIANT_DEFAULTS[SITE_VARIANT] ?? VARIANT_DEFAULTS['full'] ?? []).filter", "(['local-whales','local-social','local-polymarket',...(VARIANT_DEFAULTS[SITE_VARIANT] ?? VARIANT_DEFAULTS['full'] ?? [])]).filter");
    replace('export const FREE_MAX_PANELS = 40;', 'export const FREE_MAX_PANELS = Number.MAX_SAFE_INTEGER;');
  }
  if(path==='src/app/panel-layout.ts'){
    replace('<span class="logo">MONITOR</span><span class="logo-mobile">World Monitor</span>', '<span class="logo">wantotrading</span><span class="logo-mobile">wantotrading</span>');
    replace('<span class="mobile-menu-title">WORLD MONITOR</span>', '<span class="mobile-menu-title">wantotrading</span>');
    source=source.replaceAll('https://x.com/eliehabib','https://github.com/wtsgold').replaceAll('@eliehabib','@wtsgold');
    source=source.replace(/<svg class="x-logo"[\s\S]*?<\/svg>/g,'<span aria-hidden="true">↗</span>');
    replace("const panelsGrid = document.getElementById('panelsGrid')!;", `const panelsGrid = document.getElementById('panelsGrid')!;
      const {OpenternMonitorPanel}=await import('@/components/OpenternMonitorPanel');
      for(const key of ['local-whales','local-social','local-polymarket'])this.ctx.panels[key]=new OpenternMonitorPanel(key);`);
    replace('const defaultOrder = [...variantOrder.filter(k => activePanelSet.has(k)), ...crossVariantKeys];', "const defaultOrder = [...new Set(['markets-news','local-whales','local-social','local-polymarket',...variantOrder.filter(k => activePanelSet.has(k)),...crossVariantKeys])];");
    replace('return allOrder;\n  }\n\n  /** The layout side', "return SITE_VARIANT==='finance'?[...new Set(['markets-news','local-whales','local-social','local-polymarket',...allOrder])]:allOrder;\n  }\n\n  /** The layout side");
  }
  if(path==='src/services/meta-tags.ts')replace('document.title = variantMeta.title;', "document.title = 'wantotrading';");
  if(path==='src/app/shell-meta.ts')replace("const title = translate('shell.documentTitle');", "const title = translate('shell.documentTitle').replace('World Monitor','wantotrading');");
  if(path==='vite.config.ts')replace("Status: 'panel-support',", "Status: 'panel-support',\n  OpenternMonitor: 'panel-support',");
  if(path==='src/components/NewsPanel.ts'){
    replace('public renderNews(items: NewsItem[]): void {', `private localMarketListening = false;
  private readonly localMarketChanged = () => this.renderScopedNews();
  public renderNews(items: NewsItem[]): void {
    if(!this.localMarketListening){window.addEventListener('opentern:news-market-change',this.localMarketChanged);this.localMarketListening=true;}`);
    replace('const items = this.scopeSourceItems;', `const localDetail={items:this.scopeSourceItems,panelId:this.panelId};
    window.dispatchEvent(new CustomEvent('opentern:news-filter',{detail:localDetail}));
    const items = localDetail.items;`);
    replace('public destroy(): void {', "public destroy(): void {\n    window.removeEventListener('opentern:news-market-change',this.localMarketChanged);");
  }
  if (path === 'src/components/Map.ts') {
    replace("const layers = (SITE_VARIANT === 'tech' ? techLayers", "const layers = [...new Set<keyof MapLayers>(['waterways', 'flights', 'ais', ...(SITE_VARIANT === 'tech' ? techLayers");
    replace(": fullLayers).filter((key) => !isSunsetLayer(key) && isLayerExecutable(key, 'svg'));", ": fullLayers)])].filter((key) => !isSunsetLayer(key) && isLayerExecutable(key, 'svg') && LAYER_REGISTRY[key].premium !== 'locked');");
  }
  return source;
}

export async function buildLocalDashboard(root) {
  const previousCwd=process.cwd();
  const staging=join(dirname(root),'.opentern-dist-'+randomUUID());
  const backup=join(dirname(root),'.opentern-dist-backup-'+randomUUID());
  // Both are newly allocated, owned siblings of the explicitly selected build
  // root. Never recursively clean a path outside that parent or these prefixes.
  const owned=path=>dirname(path)===dirname(root) && /^\.opentern-dist-(?:backup-)?[a-f0-9-]+$/.test(path.split(/[\\/]/).at(-1));
  process.chdir(root);
  try {
  const { build, loadConfigFromFile } = await import(pathToFileURL(join(root, 'node_modules/vite/dist/node/index.js')).href);
  const loaded = await loadConfigFromFile({ command: 'build', mode: 'production' }, join(root, 'vite.config.ts'));
  if (!loaded) throw new Error('World Monitor Vite config is unavailable');
  const paths = ADAPTED_PATHS;
  // Record the exact transformed sources alongside the built application. The
  // installer replaces these entries in its complete corresponding-source ZIP.
  const sources = Object.fromEntries(paths.map(path => [path, adaptSource(path, readFileSync(join(root, path), 'utf8').replaceAll('\r\n', '\n'))]));
  for(const [path,file] of Object.entries(EXTRA_SOURCES))sources[path]=readFileSync(join(localRoot,file),'utf8');
  const upstreamPlugins=(await Promise.all((loaded.config.plugins ?? []).flat(Infinity))).filter(plugin=>plugin && !plugin.name?.startsWith('vite-plugin-pwa'));
  const originalOutput=loaded.config.build?.rollupOptions?.output ?? {};
  const originalChunks=originalOutput.manualChunks;
  const output={...originalOutput,manualChunks(id,api){if(id.replaceAll('\\','/').endsWith('/OpenternMonitorPanel.ts'))return 'panel-support';return typeof originalChunks==='function'?originalChunks.call(this,id,api):undefined;}};
  await build({ ...loaded.config, configFile: false, root, build:{...loaded.config.build,outDir:staging,rollupOptions:{...loaded.config.build?.rollupOptions,output}},
    plugins: [{ name: 'opentern-local-dashboard', enforce: 'pre',
      resolveId(id){const normalized=id.replaceAll('\\','/').replace(/\.ts$/,'');if(normalized===root.replaceAll('\\','/')+'/src/components/OpenternMonitorPanel' || id==='@/components/OpenternMonitorPanel')return root.replaceAll('\\','/')+'/src/components/OpenternMonitorPanel.ts';},
      load(id){const path=id.replaceAll('\\','/').slice(root.replaceAll('\\','/').length+1);if(EXTRA_SOURCES[path])return sources[path];},
      transform(code, id) {
      const path = id.replaceAll('\\', '/').slice(root.replaceAll('\\', '/').length + 1);
      if (paths.includes(path)) return { code: sources[path], map: null };
    } }, ...upstreamPlugins],
  });
  writeFileSync(join(staging, 'opentern-adapted-sources.json'), JSON.stringify(sources));
  if(existsSync(join(root,'dist')))renameSync(join(root,'dist'),backup);
  try{renameSync(staging,join(root,'dist'));}catch(error){if(existsSync(backup))renameSync(backup,join(root,'dist'));throw error;}
  if(owned(backup)&&existsSync(backup))rmSync(backup,{recursive:true,force:true});
  } finally { process.chdir(previousCwd);if(owned(staging)&&existsSync(staging))rmSync(staging,{recursive:true,force:true}); }
}

export const ADAPTED_PATHS=['src/main.ts','src/config/map-layer-definitions.ts','src/services/clerk.ts','src/services/tab-focus.ts','src/services/meta-tags.ts','src/app/shell-meta.ts','src/App.ts','src/config/panels.ts','src/components/Map.ts','src/app/panel-layout.ts','src/components/NewsPanel.ts','vite.config.ts'];
