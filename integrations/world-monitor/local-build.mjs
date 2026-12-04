// SPDX-License-Identifier: AGPL-3.0-only
// Build-time adaptations of the pinned upstream, without modifying its checkout.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// ZIP stores local DOS calendar fields. Construct those fixed fields locally,
// rather than converting UTC midnight into the previous year in western zones.
export const sourceArchiveOptions = () => ({level:6,mtime:new Date(1980,0,1,0,0,0)});

export function adaptSource(path, source) {
  const replace = (before, after) => {
    if (!source.includes(before)) throw new Error('Pinned World Monitor source changed: ' + path);
    source = source.replace(before, after);
  };
  if (path === 'src/main.ts') {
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
    });`);
  }
  if (path === 'src/config/map-layer-definitions.ts') {
    replace('return (VARIANT_LAYER_ORDER[variant] ?? VARIANT_LAYER_ORDER.full)\n    .filter(k => !isSunsetLayer(k));', `return [...new Set<keyof MapLayers>(['waterways', 'flights', 'ais', ...(VARIANT_LAYER_ORDER[variant] ?? VARIANT_LAYER_ORDER.full)])]
    .filter(k => !isSunsetLayer(k) && LAYER_REGISTRY[k].premium !== 'locked');`);
  }
  if (path === 'src/services/clerk.ts') {
    replace('return import.meta.env.VITE_CLERK_PUBLISHABLE_KEY;', 'return undefined; // Local fork has no hosted account workflow.');
  }
  if (path === 'src/App.ts') {
    replace('showProBanner(this.state.container);', 'void showProBanner; // No subscription promotion in the local dashboard.');
  }
  if (path === 'src/config/panels.ts') {
    replace("(VARIANT_DEFAULTS[SITE_VARIANT] ?? VARIANT_DEFAULTS['full'] ?? []).map(key =>", `(VARIANT_DEFAULTS[SITE_VARIANT] ?? VARIANT_DEFAULTS['full'] ?? []).filter(key => !['stock-analysis','stock-backtest','daily-market-brief','market-implications','deduction','chat-analyst','wsb-ticker-scanner','latest-brief','regional-intelligence','trade-policy','global-procurement'].includes(key) && getEffectivePanelConfig(key, SITE_VARIANT)?.premium !== 'locked').map(key =>`);
  }
  if (path === 'src/components/Map.ts') {
    replace("const layers = (SITE_VARIANT === 'tech' ? techLayers", "const layers = [...new Set<keyof MapLayers>(['waterways', 'flights', 'ais', ...(SITE_VARIANT === 'tech' ? techLayers");
    replace(": fullLayers).filter((key) => !isSunsetLayer(key) && isLayerExecutable(key, 'svg'));", ": fullLayers)])].filter((key) => !isSunsetLayer(key) && isLayerExecutable(key, 'svg') && LAYER_REGISTRY[key].premium !== 'locked');");
  }
  return source;
}

export async function buildLocalDashboard(root) {
  const previousCwd=process.cwd();
  process.chdir(root);
  try {
  const { build, loadConfigFromFile } = await import(pathToFileURL(join(root, 'node_modules/vite/dist/node/index.js')).href);
  const loaded = await loadConfigFromFile({ command: 'build', mode: 'production' }, join(root, 'vite.config.ts'));
  if (!loaded) throw new Error('World Monitor Vite config is unavailable');
  const paths = ADAPTED_PATHS;
  // Record the exact transformed sources alongside the built application. The
  // installer replaces these entries in its complete corresponding-source ZIP.
  const sources = Object.fromEntries(paths.map(path => [path, adaptSource(path, readFileSync(join(root, path), 'utf8').replaceAll('\r\n', '\n'))]));
  await build({ ...loaded.config, configFile: false, root,
    plugins: [{ name: 'opentern-local-dashboard', enforce: 'pre', transform(code, id) {
      const path = id.replaceAll('\\', '/').slice(root.replaceAll('\\', '/').length + 1);
      if (paths.includes(path)) return { code: sources[path], map: null };
    } }, ...(loaded.config.plugins ?? [])],
  });
  writeFileSync(join(root, 'dist/opentern-adapted-sources.json'), JSON.stringify(sources));
  } finally { process.chdir(previousCwd); }
}

export const ADAPTED_PATHS=['src/main.ts','src/config/map-layer-definitions.ts','src/services/clerk.ts','src/App.ts','src/config/panels.ts','src/components/Map.ts'];
