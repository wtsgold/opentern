// SPDX-License-Identifier: AGPL-3.0-only
import {getMarket} from '@/lib/markets';
import {dailyQuoteFromChart} from '@/lib/yahoo';
import {getCompanyProfile,getNews} from '@/lib/actions/finnhub.actions';
type Quote={currency?:string;symbol:string;name:string;price:number;change:number;weight:number;time:number;source:string};
const cache=new Map<string,{until:number;value:Quote[]}>(),pending=new Map<string,Promise<Quote[]>>();
async function shared(key:string,load:()=>Promise<Quote[]>){const old=cache.get(key);if(old&&old.until>Date.now())return old.value;if(pending.has(key))return pending.get(key)!;const p=load().then(value=>{cache.set(key,{until:Date.now()+60000,value});return value;}).finally(()=>pending.delete(key));pending.set(key,p);return p;}
const finite=(v:unknown)=>(typeof v==='number'||typeof v==='string'&&v.trim()!=='')&&Number.isFinite(Number(v))?Number(v):null;
async function json(url:string){const r=await fetch(url,{headers:{'User-Agent':'wantotrading/1.0'},signal:AbortSignal.timeout(10000),cache:'no-store'});if(!r.ok)throw Error('数据源返回 HTTP '+r.status);return r.json();}
async function crypto(){return shared('binance',async()=>{
 const base='https://data-api.binance.vision/api/v3/';
 const [info,ticks]=await Promise.all([json(base+'exchangeInfo'),json(base+'ticker/24hr')]);
 if(!Array.isArray(info.symbols)||!Array.isArray(ticks))throw Error('行情数据格式不完整');
 const names=new Map<string,string>((info.symbols||[]).filter((s:any)=>typeof s.symbol==='string'&&typeof s.baseAsset==='string'&&s.status==='TRADING'&&s.quoteAsset==='USDT'&&s.isSpotTradingAllowed!==false).map((s:any)=>[s.symbol,s.baseAsset]));
 return ticks.filter((t:any)=>names.has(t.symbol)&&finite(t.lastPrice)!>0&&finite(t.quoteVolume)!>0&&finite(t.priceChangePercent)!==null&&finite(t.closeTime)!>0).map((t:any)=>({symbol:'BINANCE:'+t.symbol,name:String(names.get(t.symbol)??t.symbol),price:Number(t.lastPrice),change:Number(t.priceChangePercent),weight:Number(t.quoteVolume),time:Number(t.closeTime),source:'Binance'})).sort((a:Quote,b:Quote)=>b.weight-a.weight);
 });}
const suffix:Record<string,string>={BSE:'.BO',NSE:'.NS',XETR:'.DE',FWB:'.F',TSX:'.TO',ASX:'.AX',TADAWUL:'.SR',GPW:'.WA'};
const special:Record<string,string>={'BSE:SENSEX':'^BSESN','XETR:DAX':'^GDAXI','TSX:TSX':'^GSPTSE','ASX:XJO':'^AXJO','TADAWUL:TASI':'^TASI.SR','GPW:WIG20':'WIG20.WA','GPW:WIG':'WIG.WA'};
function ticker(symbol:string,yahoo=true){const [exchange,code]=symbol.includes(':')?symbol.split(':'):['',symbol];if(yahoo&&special[symbol])return special[symbol];if(suffix[exchange])return code+suffix[exchange];if(yahoo&&['FX','FX_IDC','OANDA'].includes(exchange))return code+'=X';return code;}
async function stocks(market:string){return shared(market,async()=>{const m=getMarket(market),symbols=[...new Map([...m.pulse.map(p=>[p.symbol,p.label] as const),...m.groups.flatMap(g=>g.symbols)].map(p=>[p[0],p])).values()];const result:Quote[]=[];let cursor=0;
 await Promise.all(Array.from({length:4},async()=>{while(cursor<symbols.length){const [symbol,name]=symbols[cursor++];try{const [exchange,code]=symbol.includes(':')?symbol.split(':'):['',symbol];let ticker=special[symbol]||(suffix[exchange]?code+suffix[exchange]:code);if(['FX','FX_IDC','OANDA'].includes(exchange))ticker=code+'=X';const raw=await json('https://query1.finance.yahoo.com/v8/finance/chart/'+encodeURIComponent(ticker)+'?interval=1d&range=5d');const q=dailyQuoteFromChart(raw);const meta=raw.chart?.result?.[0]?.meta;if(q&&q.price>0)result.push({symbol,name,currency:q.currency,price:q.price,change:q.changePercent,weight:1,time:Number(meta?.regularMarketTime||0)*1000,source:'Yahoo Finance'});}catch{}}}));return result;});}
export async function marketData(market:string,kind:string,symbol?:string){
 if(kind==='news'){const news=await getNews();return {news,source:'Finnhub',notice:news.length?'':'新闻源未配置或暂时不可用。可配置 Finnhub 密钥。'};}
 if(kind==='financials'&&symbol?.startsWith('BINANCE:'))return {profile:null,source:'Binance',notice:'加密资产不适用上市公司财务指标。'};
 if(kind==='financials'&&symbol){const key=process.env.FINNHUB_API_KEY||process.env.FINNHUB_API_KEYS?.split(',')[0];if(!key)return {profile:null,source:'Finnhub',notice:'财务指标需要配置 Finnhub 密钥。'};const r=await fetch('https://finnhub.io/api/v1/stock/metric?metric=all&symbol='+encodeURIComponent(ticker(symbol,false)),{headers:{'X-Finnhub-Token':key},signal:AbortSignal.timeout(7000),next:{revalidate:3600}});if(!r.ok)throw Error('财务数据暂不可用');const d=await r.json();return {profile:d.metric||null,source:'Finnhub',notice:'财务指标按数据源原始口径展示。'};}
 if(kind==='technicals'&&symbol){const code=symbol.split(':').at(-1)!;let closes:number[],source:string;
  if(symbol.startsWith('BINANCE:')){const bars=await json('https://data-api.binance.vision/api/v3/klines?symbol='+encodeURIComponent(code)+'&interval=1d&limit=100');closes=bars.filter((b:any)=>Number(b[6])<Date.now()).map((b:any)=>Number(b[4]));source='Binance 已收盘日线';}
  else{const raw=await json('https://query1.finance.yahoo.com/v8/finance/chart/'+encodeURIComponent(ticker(symbol))+'?interval=1d&range=6mo');closes=(raw.chart?.result?.[0]?.indicators?.quote?.[0]?.close||[]).filter((v:unknown)=>typeof v==='number'&&Number.isFinite(v));source='Yahoo Finance 日线';}
  if(closes.length<50)return {profile:null,source,notice:'历史数据不足，无法计算日线指标。'};
  const sma=(n:number)=>closes.slice(-n).reduce((a,b)=>a+b,0)/n;
  let gain=0,loss=0;for(let i=1;i<closes.length;i++){const d=closes[i]-closes[i-1];if(i<=14){gain+=Math.max(d,0)/14;loss+=Math.max(-d,0)/14;}else{gain=(gain*13+Math.max(d,0))/14;loss=(loss*13+Math.max(-d,0))/14;}}
  return {profile:{'周期':'日线','收盘价':closes.at(-1),'SMA 20':sma(20),'SMA 50':sma(50),'RSI 14':loss===0?(gain===0?50:100):100-100/(1+gain/loss)},source,notice:'RSI 使用 Wilder 平滑；SMA 为算术平均。此处不运行用户自定义 Pine 指标。'};
 }
 if(kind==='profile'&&symbol?.startsWith('BINANCE:'))return {profile:{'交易对':symbol,'市场':'Binance 现货','计价币种':'USDT'},source:'Binance',notice:''};
 if(kind==='profile'&&symbol){const [exchange,code]=symbol.includes(':')?symbol.split(':'):['',symbol];const profile=await getCompanyProfile(suffix[exchange]?code+suffix[exchange]:code);return {profile,source:'Finnhub',notice:profile?'':'公司资料数据源未配置或暂时不可用。'};}
 const isCrypto=market==='crypto'||symbol?.startsWith('BINANCE:');
 const quotes=isCrypto?await crypto():await stocks(market);
 const selected=symbol?quotes.filter(q=>q.symbol===symbol||q.symbol.split(':').at(-1)===symbol):quotes;
 return {quotes:selected,total:quotes.length,source:isCrypto?'Binance 现货 / USDT':'Yahoo Finance',asOf:Math.max(0,...selected.map(q=>q.time)),notice:isCrypto?'面积按 24 小时成交额；颜色按 24 小时涨跌幅。':'覆盖当前市场配置中的代表性证券，等面积显示；日涨跌幅来自行情源，可能有延迟。'};
}
