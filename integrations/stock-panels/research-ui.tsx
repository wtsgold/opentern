import {useMemo,useState} from 'react'
import {useQuery} from '@tanstack/react-query'
import {useNavigate} from 'react-router-dom'
import {Globe,ExternalLink,FlaskConical} from 'lucide-react'
import type {FrontendExtension} from '@/extensions/types'
import {api} from '@/lib/api'
import {QK} from '@/lib/queryKeys'

type Instrument={id:string;description:string;currency:string;timezone:string}
type Bar={time:number;open:number;high:number;low:number;close:number;volume:number}
type History={symbol:Instrument;bars:Bar[];source:string;price_basis:string;volume_unit:string;fetched_at:number}
type Market='crypto'|'us'|'cn'
const defaults:Record<Market,string>={crypto:'BINANCE:BTCUSDT',us:'NASDAQ:AAPL',cn:'600519.SH'}
const inputClass='rounded border border-border bg-elevated px-3 py-2 text-sm'
const price=(v:number|undefined)=>v===undefined||!Number.isFinite(v)?'—':v.toLocaleString(undefined,{maximumFractionDigits:8})
function metrics(bars:Bar[]){
 const closes=bars.map(b=>b.close),mean=(n:number)=>closes.length<n?undefined:closes.slice(-n).reduce((a,b)=>a+b,0)/n
 let rsi:number|undefined
 if(closes.length>=15){let gain=0,loss=0;for(let i=1;i<=14;i++){const d=closes[i]-closes[i-1];gain+=Math.max(0,d)/14;loss+=Math.max(0,-d)/14}
  for(let i=15;i<closes.length;i++){const d=closes[i]-closes[i-1];gain=(gain*13+Math.max(0,d))/14;loss=(loss*13+Math.max(0,-d))/14}
  rsi=gain===0&&loss===0?50:loss===0?100:100-100/(1+gain/loss)
 }
 return {ma20:mean(20),ma50:mean(50),rsi}
}
function CandlePreview({bars}:{bars:Bar[]}){
 const sample=bars.slice(-160),low=Math.min(...sample.map(b=>b.low)),high=Math.max(...sample.map(b=>b.high)),span=high-low||Math.abs(high)*.01||1,y=(p:number)=>245-(p-low)/span*220
 if(!sample.length)return <div className="p-10 text-muted">暂无该周期行情</div>
 return <svg viewBox="0 0 1000 275" role="img" aria-label="行情预览" style={{width:'100%',height:300}}>
  {[0,.25,.5,.75,1].map(v=><g key={v}><line x1={0} x2={915} y1={y(low+span*v)} y2={y(low+span*v)} stroke="currentColor" opacity={.09}/><text x={920} y={y(low+span*v)+4} fill="currentColor" fontSize={11}>{price(low+span*v)}</text></g>)}
  {sample.map((b,i)=>{const x=10+i*890/sample.length,color=b.close>=b.open?'#43c7a5':'#e97383';return <g key={b.time}><line x1={x} x2={x} y1={y(b.high)} y2={y(b.low)} stroke={color}/><rect x={x-1.5} y={Math.min(y(b.open),y(b.close))} width={Math.max(1,Math.min(5,650/sample.length))} height={Math.max(1,Math.abs(y(b.open)-y(b.close)))} fill={color}/></g>})}
 </svg>
}
function Detail({method,symbol}:{method:string;symbol:string}){
 const query=useQuery({queryKey:QK.nativeResearch(method,{symbol}),queryFn:({signal})=>api.nativeMarket<Record<string,unknown>>({method,symbol},signal),staleTime:60000,refetchInterval:120000,retry:false})
 if(query.error&&!query.data)return <p className="text-sm text-muted p-4">{query.error.message}</p>
 if(!query.data)return <p className="text-sm text-muted p-4">加载中…</p>
 if(method==='news')return <div className="space-y-3">{((query.data.items||[]) as {title:string;publisher:string;link:string;time:number}[]).map((n,i)=><a key={n.link+i} className="block rounded border border-border p-3 text-sm" href={n.link} target="_blank" rel="noopener noreferrer"><p>{n.title}</p><small className="text-muted">{n.publisher} · {new Date(n.time).toLocaleString()}</small></a>)}{!(query.data.items as unknown[])?.length&&<p className="text-muted">该数据源暂无相关新闻</p>}</div>
 if(method==='depth')return <div><p className="text-xs text-muted mb-3">{String(query.data.source||'交易所公开盘口')} · 数量：{query.data.volume_unit==='shares'?'股数':'基础币数量'}{query.data.quote_ts?' · 报价 '+new Date(Number(query.data.quote_ts)).toLocaleString():''}{query.error?' · 刷新失败，显示上次结果':''}</p><div className="grid grid-cols-2 gap-4">{['bids','asks'].map((side)=><div key={side}><h3 className="mb-2">{side==='bids'?'买盘':'卖盘'}</h3>{((query.data![side]||[]) as number[][]).slice(0,10).map((row,i)=><p key={i} className="flex justify-between text-sm"><span>{price(row[0])}</span><span>{price(row[1])}</span></p>)}</div>)}</div></div>
 const labels:Record<string,string>={market_cap:'市值',shares:'股本',pe:'市盈率',revenue:'营收（TTM）',net_income:'净利润（TTM）',currency:'货币',source:'来源',period:'期间'}
 return <dl className="grid grid-cols-2 gap-2 text-sm">{Object.entries(labels).map(([key,label])=><div key={key} className="flex justify-between rounded border border-border p-3"><dt>{label}</dt><dd>{typeof query.data![key]==='number'?price(query.data![key] as number):String(query.data![key]??'—')}</dd></div>)}</dl>
}
export function GlobalResearch(){
 const go=useNavigate()
 const [market,setMarket]=useState<Market>('crypto'),[exchange,setExchange]=useState('BINANCE'),[symbol,setSymbol]=useState(defaults.crypto),[input,setInput]=useState(''),[interval,setInterval]=useState('1D'),[tab,setTab]=useState('bars'),[filter,setFilter]=useState('')
 const catalog=useQuery({queryKey:QK.nativeResearch('catalog',{market,exchange}),queryFn:({signal})=>api.nativeMarket<{symbols:Instrument[];coverage:string}>({method:'catalog',market,exchange},signal),staleTime:300000,retry:false})
 const history=useQuery({queryKey:QK.nativeResearch('bars',{symbol,interval}),queryFn:({signal})=>api.nativeMarket<History>({method:'bars',symbol,tf:interval,count:500},signal),staleTime:25000,refetchInterval:30000,retry:false})
 const search=useQuery({queryKey:QK.nativeResearch('search',{market,query:filter,exchange}),queryFn:({signal})=>api.nativeMarket<{symbols:Instrument[]}>({method:'search',market,query:filter,exchange},signal),enabled:filter.trim().length>=2,staleTime:60000,retry:false})
 const shown=history.data
 const technical=useMemo(()=>metrics(shown?.bars||[]),[shown]),rows=(search.data?.symbols||catalog.data?.symbols||[]).filter(s=>!filter||s.id.toLowerCase().includes(filter.toLowerCase())||s.description.toLowerCase().includes(filter.toLowerCase())).slice(0,250)
 const navigate=(backtest:boolean)=>{if(backtest&&(/\.(SH|SS|SZ|BJ)$/i.test(symbol)||shown?.symbol.currency==='CNY')){go('/backtest');return}const host=(window as unknown as {ipc?:{postMessage:(body:string)=>void}}).ipc;if(!host){window.alert('请在 wantotrading 桌面程序中使用主图与回测');return}host.postMessage(JSON.stringify({action:'open-market-chart',symbol,interval,view:backtest?'backtest':'chart'}))}
 return <div className="space-y-5 p-4" data-wanto-research>
  <div className="flex flex-wrap items-center gap-3"><Globe size={22}/><h1 className="text-xl font-semibold">全市场研究</h1><span className="text-xs text-muted">wantotrading 内置行情 · 无需额外密钥</span></div>
  <div className="flex flex-wrap gap-2"><select aria-label="研究市场" className={inputClass} value={market} onChange={e=>{const next=e.target.value as Market;setMarket(next);setSymbol(next==='crypto'?exchange+':BTCUSDT':defaults[next]);setInput('');setFilter('');setTab('bars')}}><option value="crypto">加密货币</option><option value="us">美股</option><option value="cn">A 股</option></select>
   {market==='crypto'&&<select aria-label="交易所" className={inputClass} value={exchange} onChange={e=>{setExchange(e.target.value);setSymbol(e.target.value+':BTCUSDT');setInput('');setFilter('')}}><option>BINANCE</option><option>GATE</option><option>OKX</option></select>}
   <input aria-label="代码或名称" placeholder="搜索或输入交易代码" className={inputClass+' min-w-48'} value={input} onChange={e=>setInput(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'){setFilter(input);if(/^[A-Za-z0-9:^._!-]+$/.test(input)&&/[:.]|^[A-Z]+$/.test(input))setSymbol(input.toUpperCase())}}}/><button className={inputClass} onClick={()=>setFilter(input)}>搜索</button>
   <select aria-label="研究周期" className={inputClass} value={interval} onChange={e=>setInterval(e.target.value)}>{['1m','3m','5m','15m','30m','1h','4h','1D','1W'].map(v=><option key={v}>{v}</option>)}</select>
   <button disabled={!shown} className={inputClass+' inline-flex gap-1 items-center disabled:opacity-40'} onClick={()=>navigate(false)}><ExternalLink size={15}/>图表与指标</button><button disabled={!shown} className={inputClass+' inline-flex gap-1 items-center disabled:opacity-40'} onClick={()=>navigate(true)}><FlaskConical size={15}/>回测</button>
  </div>
  <div className="grid gap-4 lg:grid-cols-[240px_1fr]">
   <aside className="max-h-[650px] overflow-auto rounded border border-border p-2"><p className="text-xs text-muted p-2">{market==='crypto'?'交易所现货目录':market==='cn'?'沪深北 A 股目录':'常用标的；可搜索更多代码'} · {catalog.data?.symbols.length||0} 个<br/>最多显示 250 个；搜索可定位其他标的</p>{(catalog.error||search.error)&&<p className="text-xs text-muted p-2">{(catalog.error||search.error)?.message}</p>}{rows.map(s=><button key={s.id} className={'block w-full rounded p-2 text-left text-sm '+(symbol===s.id?'bg-elevated':'hover:bg-elevated')} onClick={()=>setSymbol(s.id)}><strong>{s.id}</strong><small className="block truncate text-muted">{s.description}</small></button>)}</aside>
   <section className="min-w-0 space-y-4"><div className="rounded border border-border p-4"><h2 className="font-semibold">{symbol}</h2><p className="text-xs text-muted">{shown?.source||'行情加载中'} · {shown?.symbol.currency} · {shown?.symbol.timezone}</p><div className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-4">{[['最新价格',shown?.bars.at(-1)?.close],['MA20',technical.ma20],['MA50',technical.ma50],['RSI14',technical.rsi]].map(([label,value])=><div key={String(label)}><small className="text-muted">{label}</small><p className="text-lg font-semibold">{price(value as number|undefined)}</p></div>)}</div></div>
    {history.error&&<p className="text-sm text-muted">{history.error.message}。已加载的历史数据会保留。</p>}
    <div className="flex flex-wrap gap-2">{[['bars','行情与技术'],['news','新闻'],['fundamentals','财务'],['depth','盘口']].map(([key,label])=><button className={inputClass+(tab===key?' font-semibold':' text-muted')} key={key} onClick={()=>setTab(key)}>{label}</button>)}</div>
    {tab==='bars'?<div className="rounded border border-border p-3"><CandlePreview bars={shown?.bars||[]}/><p className="text-xs text-muted">{shown?.bars.length||0} 根 K 线 · 指标包含当前 K 线 · {shown?.volume_unit==='base_asset'?'成交量为基础币数量':'成交量为股数；股票价格口径与主程序一致'}{history.isFetching?' · 刷新中':''}</p></div>:<Detail method={tab} symbol={symbol}/>}
    <p className="text-xs text-muted">{shown?.fetched_at?'更新于 '+new Date(shown.fetched_at).toLocaleString()+'。':''}股票行情可能延迟。财务仅提供数据源可用的当前 TTM 指标，不含完整历史报表。美股暂无免费完整盘口。A 股回测使用独立研究引擎；美股与币种使用主程序策略实验室。</p>
   </section>
  </div>
 </div>
}
const extension:FrontendExtension={id:'wantotrading.research',apiVersion:1,routes:[{id:'native-research',path:'/global-research',component:GlobalResearch}],navigation:[{id:'native-research',routeId:'native-research',label:'全市场研究',icon:Globe,order:0}]}
export default extension
