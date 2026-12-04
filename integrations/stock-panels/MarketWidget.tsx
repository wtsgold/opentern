'use client';
// SPDX-License-Identifier: AGPL-3.0-only
import {useEffect,useState,useRef} from 'react';
import {treemap} from '@/lib/wanto-treemap';
type Q={currency?:string;symbol:string;name:string;price:number;change:number;weight:number;time:number;source:string};
type Props={scriptUrl:string;config:Record<string,unknown>;height?:number;className?:string;allowExpand?:boolean;labels?:unknown};
// Keep the upstream prop contract, but load no third-party widget or iframe.
const loads=new Map<string,Promise<any>>();
function load(url:string){if(!loads.has(url)){const p=fetch(url).then(async r=>{const d=await r.json();if(!r.ok)throw Error(d.error||'数据源暂时不可用');return d;});loads.set(url,p);setTimeout(()=>loads.delete(url),30000);}return loads.get(url)!;}
export default function MarketWidget({scriptUrl,config,height=560,allowExpand}:Props){
 const [data,setData]=useState<any>(null),[error,setError]=useState(''),[expanded,setExpanded]=useState(false),[query,setQuery]=useState('');
 const plot=useRef<HTMLDivElement>(null),[size,setSize]=useState({width:800,height:360});
 useEffect(()=>{const node=plot.current;if(!node)return;const observer=new ResizeObserver(([entry])=>setSize({width:entry.contentRect.width,height:entry.contentRect.height}));observer.observe(node);return()=>observer.disconnect();},[data]);
 const kind=/heatmap/.test(scriptUrl)?'heatmap':/timeline/.test(scriptUrl)?'news':/financials/.test(scriptUrl)?'financials':/technical-analysis/.test(scriptUrl)?'technicals':/profile/.test(scriptUrl)?'profile':'quotes';
 const symbol=typeof config.symbol==='string'?config.symbol:undefined;
 const market=typeof window==='undefined'?'us':new URLSearchParams(window.location.search).get('market')||document.cookie.match(/(?:^|; )openstock-market=([^;]+)/)?.[1]||'us';
 const url='/api/wanto-market?'+new URLSearchParams({market,kind,...(symbol?{symbol}:{})});
 useEffect(()=>{let active=true;const refresh=()=>{if(document.hidden)return;load(url).then(d=>{if(active){setData(d);setError('');}}).catch(e=>{if(active)setError(e.message);});};refresh();const interval=setInterval(refresh,60000);document.addEventListener('visibilitychange',refresh);return()=>{active=false;clearInterval(interval);document.removeEventListener('visibilitychange',refresh);};},[url]);
 useEffect(()=>{if(!expanded)return;const key=(e:KeyboardEvent)=>{if(e.key==='Escape')setExpanded(false);};window.addEventListener('keydown',key);return()=>window.removeEventListener('keydown',key);},[expanded]);
 const quotes:Q[]=(data?.quotes||[]).filter((q:Q)=>[q.symbol,q.name].some(s=>s.toLowerCase().includes(query.toLowerCase()))).slice(0,200);
 const rectangles=treemap(quotes,size.width,size.height);
 if(symbol&&kind==='quotes'){
  const q=quotes[0];return <div data-wanto-market-widget="quote" style={{height,padding:12,display:'flex',flexDirection:'column',gap:6,minWidth:0,overflow:'hidden'}}><span style={{fontSize:13,color:'#b8c6ce'}}>{q?.name||symbol}</span>{q?<><strong style={{fontSize:23}}>{q.price.toLocaleString(undefined,{maximumFractionDigits:8})}</strong><span style={{color:q.change>=0?'#55d6ac':'#ee7d89'}}>{q.change>0?'+':''}{q.change.toFixed(2)}%</span><small style={{fontSize:10,color:'#aab5bf'}}>{q.symbol.startsWith("BINANCE:")?"Binance / USDT":q.source+" / "+(q.currency||"")} · {new Date(q.time).toLocaleTimeString()}</small></>:<small>{error||'正在加载行情…'}</small>}</div>;
 }
 return <div data-wanto-market-widget={kind} style={{height:expanded?'auto':height,position:expanded?'fixed':'relative',inset:expanded?12:undefined,zIndex:expanded?100:undefined,background:'var(--card,#111820)',padding:12,borderRadius:12,display:'flex',flexDirection:'column',overflow:'hidden'}}>
  <div style={{display:'flex',gap:10,alignItems:'center',marginBottom:8,fontSize:12}}><span style={{flex:1,color:'var(--muted-foreground,#aab5bf)'}}>{data?.source||'wantotrading 数据服务'}</span>{allowExpand&&<button onClick={()=>setExpanded(!expanded)}>{expanded?'退出全屏':'全屏'}</button>}</div>
  {kind==='heatmap'&&<input aria-label="搜索热力图" placeholder="搜索代码或名称" value={query} onChange={e=>setQuery(e.target.value)} style={{padding:'7px 10px',background:'transparent',border:'1px solid #34414c',borderRadius:6,marginBottom:8}}/>}
  {error&&<p role="status" style={{color:'#e0b16f',fontSize:12}}>{error}{data?'（保留上次有效结果）':''}</p>}
  {!data&&!error&&<p>正在加载行情…</p>}
  <div style={{flex:1,minHeight:0,overflow:'auto'}}>
  {kind==='heatmap'?<div ref={plot} data-wanto-heatmap style={{position:'relative',height:'100%',minHeight:100}}>{rectangles.map(({item:q,x,y,width,height})=><a key={q.symbol} href={'/stocks/'+encodeURIComponent(q.symbol)} title={`${q.name} · ${q.symbol}\n${q.price} ${q.currency||"USDT"} · ${q.change.toFixed(2)}%\n${new Date(q.time).toLocaleString()}`} style={{position:'absolute',left:x,top:y,width,height,boxSizing:'border-box',border:'1px solid #172029',display:'flex',alignItems:'center',justifyContent:'center',flexDirection:'column',background:Math.abs(q.change)<.01?'#34434c':q.change>=0?`rgba(18,145,103,${.4+Math.min(Math.abs(q.change)/15,.6)})`:`rgba(195,55,72,${.4+Math.min(Math.abs(q.change)/15,.6)})`,color:'#fff',fontSize:11,overflow:'hidden',textDecoration:'none'}}>{width>34&&height>24&&<><span>{q.name}</span>{height>35&&<span>{q.change>0?'+':''}{q.change.toFixed(2)}%</span>}</>}</a>)}</div>
  :kind==='news'?<div>{(data?.news||[]).map((n:any)=><a key={n.id||n.url} href={n.url} target="_blank" rel="noopener noreferrer" style={{display:'block',padding:12,color:'inherit',borderBottom:'1px solid #34414c'}}>{n.headline||n.title}</a>)}</div>
  :['profile','financials','technicals'].includes(kind)?<dl>{Object.entries(data?.profile||{}).filter(([,v])=>typeof v==='string'||typeof v==='number').map(([k,v])=><div key={k} style={{padding:6}}><dt>{k}</dt><dd>{String(v)}</dd></div>)}</dl>
  :<table style={{width:'100%',fontSize:12}}><thead><tr><th>证券</th><th>价格</th><th>涨跌幅</th></tr></thead><tbody>{quotes.map(q=><tr key={q.symbol}><td><a href={'/stocks/'+encodeURIComponent(q.symbol)} style={{color:'inherit'}}>{q.name}</a></td><td>{q.price.toLocaleString(undefined,{maximumFractionDigits:8})}</td><td style={{color:q.change>=0?'#55d6ac':'#ee7d89'}}>{q.change.toFixed(2)}%</td></tr>)}</tbody></table>}
  {data&&quotes.length===0&&kind==='quotes'&&<p>当前范围暂无可用行情。</p>}
  </div><p style={{fontSize:10,color:'var(--muted-foreground,#aab5bf)',marginTop:8}}>{data?.notice}{data?.total?` · ${data.total} 个品种，最多显示 200 个`:''}{data?.asOf?` · ${new Date(data.asOf).toLocaleString()}`:''}</p>
 </div>;
}
