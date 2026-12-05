// SPDX-License-Identifier: MIT
import {readFileSync,writeFileSync,mkdirSync,copyFileSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const local=dirname(fileURLToPath(import.meta.url));
export function adapt(root,application){
 const files=[];const original=p=>execFileSync('git',['-C',root,'show','HEAD:'+p],{encoding:'utf8'});
 const put=(path,content)=>{mkdirSync(dirname(join(root,path)),{recursive:true});writeFileSync(join(root,path),content);files.push(path);};
 const edit=(path,fn)=>put(path,fn(original(path)));
 if(application==='tick-stock-panel'){
  put('backend/app/plugins/wantotrading/__init__.py','');
  put('backend/app/plugins/wantotrading/provider.py',readFileSync(join(local,'native-provider.py'),'utf8'));
  put('backend/tests/test_wantotrading_provider.py',readFileSync(join(local,'native-provider-test.py'),'utf8'));
  put('backend/app/plugins/wantotrading/plugin.yaml',`name: wantotrading
display_name: "wantotrading 内置公开行情"
runtime: none
entry: app.plugins.wantotrading.provider:WantotradingProvider
check: app.plugins.wantotrading.provider:availability
datasets: [daily, minute, realtime, depth5, adj_factor]
description: "无需密钥。A股目录与五档快照来自新浪，历史K线和公司行动复用主程序Yahoo源；分钟历史有限，不提供付费L2及完整财务报表。"
homepage: "https://github.com/wtsgold/wantotrading"
`);
  edit('backend/app/services/preferences.py',s=>s.replace('import copy','import copy\nimport os').replaceAll('"tickflow") or "tickflow"','("wantotrading" if os.getenv("WANTO_MARKET_TOKEN") else "tickflow")) or "tickflow"'));
  put('frontend/src/custom/wantotrading/extension.tsx',readFileSync(join(local,'research-ui.tsx'),'utf8'));
  edit('frontend/src/lib/api.ts',s=>s.replace('export const api = {',`export const api = {
  nativeMarket: <T>(body: Record<string, unknown>, signal?: AbortSignal) => request<T>('/wanto-market-data', {method:'POST',body:JSON.stringify(body),signal,quiet:true,timeoutMs:65000}),`));
  edit('frontend/src/lib/queryKeys.ts',s=>s.replace('export const QK = {',`export const QK = {
  nativeResearch: (method: string, args: Record<string, unknown>) => ['native-research',method,args] as const,`));
  const tracked=execFileSync('git',['-C',root,'ls-files','-z'],{encoding:'utf8'}).split('\0').filter(p=>/^frontend\/src\/.+\.tsx$/.test(p));
  for(const path of tracked){const s=original(path),next=s.replaceAll('Tick Stock Panel','wantotrading').replaceAll('TSP ·','wantotrading ·');if(next!==s)put(path,next);}
  for(const path of ['frontend/index.html','frontend/src/components/Layout.tsx','frontend/src/components/Logo.tsx','frontend/src/pages/Auth.tsx','frontend/src/pages/Branding.tsx','backend/app/main.py'])edit(path,s=>s.replaceAll('Tick Stock Panel','wantotrading'));
  edit('frontend/index.html',s=>s.replaceAll('Tick Stock Panel','wantotrading').replace('</body>','<footer id="wanto-source" style="position:fixed;bottom:4px;right:12px;z-index:50;font:10px sans-serif"><a href="/wanto-source" style="color:#aab5bf">源码</a> · <a href="/wanto-license" style="color:#aab5bf">许可</a></footer></body>'));
 }else{
  // Keep the real auth/database features. Market widgets render our provider
  // results and never load the upstream TradingView iframe implementation.
  for(const [path,source] of [['components/TradingViewWidget.tsx','MarketWidget.tsx'],['lib/wanto-market.ts','openstock-market.ts'],['lib/wanto-treemap.ts','treemap.ts'],['app/api/wanto-market/route.ts','market-route.ts'],['__tests__/wanto-market.test.ts','market.test.ts']])put(path,readFileSync(join(local,source),'utf8'));
  put('components/stocks/StockChart.tsx',"export default function StockChart(_props:{tvSymbol:string;scriptUrl:string}){return null;}\n");
  edit('components/seo/TradingViewEmbed.tsx',s=>s.replace(/<p className="tradingview-widget-copyright">[\s\S]*?<\/p>/,'<p className="text-xs text-faint">wantotrading · 行情源见面板</p>'));
  edit('app/layout.tsx',s=>s.replace(/import \{ Plus_Jakarta_Sans[^\n]*\n/,'').replace(/const jakarta = [\s\S]*?export const metadata/,'export const metadata').replace('`${jakarta.variable} ${arabic.variable} ${plexMono.variable} font-sans antialiased`','"font-sans antialiased"').replace('import { Analytics } from "@vercel/analytics/next";','').replace('import OntoLaunchCard from "@/components/OntoLaunchCard";','').replace('<OntoLaunchCard />','').replace('<Analytics />','').replaceAll('OpenStock','wantotrading'));
  // Literal brand strings only; never rename identifiers, model collections,
  // storage keys or required third-party attribution.
  const tracked=execFileSync('git',['-C',root,'ls-files','-z'],{encoding:'utf8'}).split('\0').filter(p=>/^(components|messages)\/.+\.(tsx|json)$/.test(p));
  for(const path of tracked){if(files.includes(path))continue;const s=original(path),next=s.replaceAll('OpenStock Cloud','wantotrading 本地警报').replaceAll('OpenStock','wantotrading').replaceAll('/assets/images/logo.png','/wantotrading-wordmark.svg');if(s!==next)put(path,next);}
  const sidebarPath='components/shell/Sidebar.tsx';
  let sidebar=readFileSync(join(root,sidebarPath),'utf8');
  const adStart=sidebar.indexOf('            <div className="flex flex-col gap-1.5">');
  const adEnd=sidebar.indexOf('            <div className="flex items-center gap-2.5 border-t',adStart);
  if(adStart<0||adEnd<adStart)throw Error('Pinned sponsor layout changed');
  sidebar=sidebar.slice(0,adStart)+sidebar.slice(adEnd);
  sidebar=sidebar.replace('import { SIDEBAR_SPONSOR_SLOTS, sidebarSponsors } from "@/lib/sponsors";','').replace('import SponsorLink from "@/components/sponsors/SponsorLink";','').replace('    const partners = sidebarSponsors();','').replace('    const openSlots = SIDEBAR_SPONSOR_SLOTS - partners.length;','');
  put(sidebarPath,sidebar);
  put('components/sponsors/SponsorsBand.tsx','export default function SponsorsBand(){return null;}\n');
  const merge=(a,b)=>{for(const [k,v]of Object.entries(b))a[k]=v&&typeof v==='object'?merge(a[k]||{},v):v;return a;};
  const english=JSON.parse(original('messages/en.json').replaceAll('OpenStock','wantotrading'));
  merge(english,{Dashboard:{sub:'{market} · Provider and timestamp shown in each panel',stockHeatmapTitle:'Stock heatmap',heatmapSub:'Stocks: equal area. Crypto: 24h turnover. Colours: price change.',leadersSub:'Configured market groups',pulseSubTradingView:'wantotrading market data'}});
  merge(english,{StockPage:{financialsTitle:'Financial metrics',financialsSub:'Finnhub metrics; an API key is required',technicalsSub:'Daily SMA and Wilder RSI from our data source'},StockHeader:{quoteViaTradingView:'quote via wantotrading'},WatchlistPage:{alertsSubCloud:'Configure the local alert service'},AlertsPanel:{cloudTitle:'Local alert service is not configured',cloudBody:'Use the main chart alert panel for desktop and Telegram alerts. Email alerts in this module need SMTP and a background worker.',seeCloud:'Data settings',movedNotice:'Email alerts are paused until the local service is configured.'},CreateAlertModal:{cloudTitle:'Configure the local alert service',cloudBody:'This module requires SMTP and an alert worker. The main chart already provides desktop and Telegram alerts.',seeCloud:'Data settings',selfHost:'Settings'}});
  put('messages/en.json',JSON.stringify(english,null,2));
  put('messages/zh.json',JSON.stringify(merge(JSON.parse(JSON.stringify(english)),JSON.parse(readFileSync(join(local,'zh.json'),'utf8'))),null,2));
  edit('i18n/config.ts',s=>s.replace("['en', 'pl', 'ar']","['en', 'pl', 'ar', 'zh']").replace("ar: 'العربية'","ar: 'العربية', zh: '中文'"));
  edit('__tests__/messages.test.ts',s=>s.replace("toEqual(['ar', 'en', 'pl'])","toEqual(['ar', 'en', 'pl', 'zh'])"));
  put('components/IndexPulse.tsx',`import MarketWidget from '@/components/TradingViewWidget';import {getMarket,type Market} from '@/lib/markets';import type {Locale} from '@/i18n/config';export default function IndexPulse({market=getMarket('us'),locale}:{market?:Market;locale?:Locale}){return <div className="bento">{market.pulse.map(p=><div className="bento-tile min-w-0 p-1.5" key={p.symbol}><MarketWidget scriptUrl="quote" config={{symbol:p.symbol,locale}} height={140}/></div>)}</div>;}export const PulseSkeleton=()=> <div>Loading…</div>;`);
  edit('app/globals.css',s=>s+'\n:root{--font-jakarta:"Segoe UI","Microsoft YaHei",sans-serif;--font-plex-mono:Consolas,monospace;--font-arabic:Arial,sans-serif;}\n');
  edit('app/(root)/dashboard/page.tsx',s=>s.replace('{native && <LocalizedDataFreshness />}',''));
  put('public/wantotrading-wordmark.svg','<svg xmlns="http://www.w3.org/2000/svg" width="220" height="44" viewBox="0 0 220 44"><path stroke="#55d6ac" stroke-width="3" fill="none" d="M8 6v30m-5-22h10v13H3zM24 2v38m-5-29h10v23H19z"/><text x="39" y="29" fill="#f0f4f8" font-family="system-ui,sans-serif" font-size="24" font-weight="650">wantotrading</text></svg>');
  edit('components/shell/AppShell.tsx',s=>s.replace('import UpdateBanner from "@/components/UpdateBanner";','').replace('<UpdateBanner labels={{ new: t(\'new\'), seeWhatsNew: t(\'seeWhatsNew\'), fullChangelog: t(\'fullChangelog\') }} />','<footer id="wanto-source" className="text-xs text-faint"><a href="/wanto-settings">数据源设置</a> · <a href="/wanto-source">下载完整源码</a> · <a href="/wanto-license">原项目许可</a></footer>'));
  edit('lib/actions/finnhub.actions.ts',s=>s.replace(/const FINNHUB_KEYS = ([\s\S]*?\.filter\(Boolean\));/, 'function finnhubKeys(){return $1;}').replace(/\bFINNHUB_KEYS\b/g,'finnhubKeys()')
   .replace('export async function getQuote(symbol: string, revalidateSeconds = 0) {',`export async function getQuote(symbol: string, revalidateSeconds = 0) {
    if(!finnhubKeys().length){if(process.env.WANTO_LOCAL_BUILD==='1')return null;try{const {marketData}=await import('@/lib/wanto-market');const d=await marketData(symbol.startsWith('BINANCE:')?'crypto':'us','quotes',symbol);const q=d.quotes?.[0];return q?{c:q.price,d:q.price-q.price/(1+q.change/100),dp:q.change,t:q.time/1000}:null;}catch{return null;}}
   `)
   .replace(/if \(finnhubKeys\(\)\.length === 0\) \{\s*\/\/ If no token[\s\S]*?return \[\];\s*\}/,`if(!finnhubKeys().length){const term=(query||'').trim().toLowerCase();let list=POPULAR_STOCKS.map(s=>({symbol:s.symbol,name:s.name,exchange:s.exchange,type:'Stock',isInWatchlist:false}));if(term)list=list.filter(s=>(s.symbol+' '+s.name).toLowerCase().includes(term));if(term&&list.length===0){try{const {marketData}=await import('@/lib/wanto-market');const d=await marketData('crypto','quotes');list=(d.quotes||[]).filter(q=>(q.symbol+' '+q.name).toLowerCase().includes(term)).map(q=>({symbol:q.symbol,name:q.name,exchange:'Binance',type:'Crypto',isInWatchlist:false}));}catch{}}return list.slice(0,30);}`));
  edit('database/mongoose.ts',s=>s.replace("dns.setServers(['8.8.8.8']);",'// Use the operating system resolver; the bundled database is local.').replace('MongoDB: Custom DNS settings applied','MongoDB: Local resolver settings applied'));
  edit('lib/constants.ts',s=>s.replace('https://github.com/Open-Dev-Society/OpenStock','https://github.com/wtsgold/wantotrading'));
  edit('app/(root)/stocks/[symbol]/page.tsx',s=>s.replace(/\{isChartEmbeddable\(tvSymbol\) \? \([\s\S]*?\n                    \)\}/,'').replace('Oscillators and moving averages, 1h','Daily indicators'));
  edit('next.config.ts',s=>s.replace('ignoreBuildErrors: true','ignoreBuildErrors: false').replace("async redirects() {","async rewrites(){return [{source:'/wanto',destination:'/dashboard'}];},\n    async redirects() {"));
 }
 return [...new Set(files)];
}
