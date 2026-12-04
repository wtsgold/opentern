import {describe,it,expect,vi} from 'vitest';
vi.mock('@/lib/actions/finnhub.actions',()=>({getCompanyProfile:vi.fn(),getNews:vi.fn(async()=>[])}));
import {marketData} from '@/lib/wanto-market';
import {treemap} from '@/lib/wanto-treemap';
it('heatmap preserves weight ratios, fills its bounds and never overlaps cells',()=>{
 const items=[{weight:7},{weight:2},{weight:1}];const cells=treemap(items,800,400);expect(cells).toHaveLength(3);
 expect(cells.reduce((s,c)=>s+c.width*c.height,0)).toBeCloseTo(320000,5);
 for(const cell of cells){expect(cell.width*cell.height/320000).toBeCloseTo(cell.item.weight/10,8);expect(cell.x+cell.width).toBeLessThanOrEqual(800.000001);expect(cell.y+cell.height).toBeLessThanOrEqual(400.000001);}
 for(let i=0;i<cells.length;i++)for(let j=i+1;j<cells.length;j++){const a=cells[i],b=cells[j];const overlap=Math.max(0,Math.min(a.x+a.width,b.x+b.width)-Math.max(a.x,b.x))*Math.max(0,Math.min(a.y+a.height,b.y+b.height)-Math.max(a.y,b.y));expect(overlap).toBeCloseTo(0,5);}
 expect(treemap([{weight:0},{weight:NaN}],10,10)).toEqual([]);
});
describe('own market data',()=>{
 it('includes only active Binance USDT spot pairs; retains percent and turnover units',async()=>{
  vi.stubGlobal('fetch',vi.fn(async(url:string)=>({ok:true,json:async()=>url.endsWith('exchangeInfo')?{symbols:[{symbol:'AAAUSDT',baseAsset:'AAA',quoteAsset:'USDT',status:'TRADING',isSpotTradingAllowed:true},{symbol:'OLDUSDT',baseAsset:'OLD',quoteAsset:'USDT',status:'BREAK'},{symbol:'NULLUSDT',baseAsset:'NULL',quoteAsset:'USDT',status:'TRADING'}]}:[{symbol:'AAAUSDT',lastPrice:'2',priceChangePercent:'3.5',quoteVolume:'9000',closeTime:123456},{symbol:'OLDUSDT',lastPrice:'1',priceChangePercent:'99',quoteVolume:'100000',closeTime:123456},{symbol:'NULLUSDT',lastPrice:'1',priceChangePercent:null,quoteVolume:'9',closeTime:123456}]})));
  const r:any=await marketData('crypto','heatmap');expect(r.quotes).toEqual([{symbol:'BINANCE:AAAUSDT',name:'AAA',price:2,change:3.5,weight:9000,time:123456,source:'Binance'}]);expect(r.asOf).toBe(123456);
 });
 it('computes daily SMA and Wilder RSI from known synthetic closes',async()=>{
  vi.stubGlobal('fetch',vi.fn(async()=>({ok:true,json:async()=>Array.from({length:60},(_,i)=>[0,0,0,0,String(i+1),0,1])})));
  const r:any=await marketData('crypto','technicals','BINANCE:TESTUSDT');expect(r.profile['SMA 20']).toBe(50.5);expect(r.profile['SMA 50']).toBe(35.5);expect(r.profile['RSI 14']).toBe(100);
 });
 it('does not calculate technicals with insufficient history',async()=>{
  vi.stubGlobal('fetch',vi.fn(async()=>({ok:true,json:async()=>Array.from({length:5},()=>[0,0,0,0,'1',0,1])})));
  const r:any=await marketData('crypto','technicals','BINANCE:TESTUSDT');expect(r.profile).toBeNull();expect(r.notice).toContain('不足');
 });
});
