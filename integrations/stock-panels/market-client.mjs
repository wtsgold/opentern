// SPDX-License-Identifier: MIT
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
const methods=new Set(['status','catalog','search','bars','quotes','news','fundamentals','corporate','depth']);
function supportedSymbol(value){
 if(typeof value!=='string'||value.length>64)return false;
 const id=value.toUpperCase();
 if(/^(BINANCE|GATE|OKX|BYBIT|COINBASE|KRAKEN|NSE|BSE):[A-Z0-9._-]+$/.test(id))return true;
 if(/^(YAHOO:)?\d{6}\.(SH|SS|SZ|BJ)$/.test(id))return true;
 const parts=id.split(':');if(parts.length>2||parts.length===2&&!['NASDAQ','NYSE','AMEX','YAHOO','SP','DJ','CBOE'].includes(parts[0]))return false;
 const ticker=parts.at(-1);
 return /^[A-Z0-9^][A-Z0-9^._-]{0,31}$/.test(ticker)&&(!ticker.includes('.')||/\.[AB]$/.test(ticker))&&!ticker.endsWith('-USD');
}
export function createMarketClient(binary,cache,{spawnWorker=spawn}={}){
 let child,reader,next=1,closed=false;const pending=new Map();
 function stop(error){for(const {reject,timer}of pending.values()){clearTimeout(timer);reject(error);}pending.clear();}
 function start(){
  if(child)return;
  if(!binary)throw Error('请从更新后的 wantotrading 打开此模块，以使用内置行情');
  const owned=spawnWorker(binary,['--market-data-worker',cache],{windowsHide:true,stdio:['pipe','pipe','pipe']});child=owned;
  owned.stderr.on('data',()=>{});owned.on('error',()=>{if(child!==owned)return;stop(Error('内置行情服务未能启动'));child=null;});
  const lines=createInterface({input:owned.stdout,crlfDelay:Infinity});reader=lines;
  lines.on('line',line=>{if(line.length>12*1024*1024)return stop(Error('行情响应过大'));let record;try{record=JSON.parse(line);}catch{return;}
   const request=pending.get(record.id);if(!request)return;pending.delete(record.id);clearTimeout(request.timer);
   if(record.ok){
    if(request.query.method==='search'&&(request.query.market||'us')==='us'&&Array.isArray(record.data?.symbols))record.data.symbols=record.data.symbols.filter(s=>/^(NASDAQ|NYSE|AMEX):/.test(s.id));
    request.resolve(record.data);
   }else request.reject(Error(record.error||'行情源未提供该数据'));
  });
  owned.once('exit',()=>{lines.close();if(child!==owned)return;child=null;stop(Error('内置行情服务已退出'));});
 }
 return {
  call(query){
   if(closed)return Promise.reject(Error('行情服务已关闭'));
   if(!query||!methods.has(query.method)||Object.hasOwn(query,'id'))return Promise.reject(Error('不支持的行情请求'));
   if(query.symbol!==undefined&&!supportedSymbol(query.symbol)||query.symbols!==undefined&&(!Array.isArray(query.symbols)||query.symbols.length>256||!query.symbols.every(supportedSymbol)))return Promise.reject(Error('该代码不在此研究入口的支持范围内；请选择加密货币、美股或沪深北 A 股代码'));
   if(pending.size>=12)return Promise.reject(Error('行情查询繁忙，请稍后重试'));
   try{start();}catch(e){return Promise.reject(e);}
   const id=next++;
   return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{pending.delete(id);reject(Error('行情数据请求超时，请稍后重试'));},65000);
    pending.set(id,{resolve,reject,timer,query});
    child.stdin.write(JSON.stringify({...query,id})+'\n',error=>{if(error){clearTimeout(timer);pending.delete(id);reject(Error('行情连接已断开'));}});
   });
  },
  async close(){closed=true;stop(Error('行情服务已关闭'));if(!child)return;const owned=child;let timer;const exited=new Promise(ok=>owned.once('exit',ok));owned.stdin.end();await Promise.race([exited,new Promise(ok=>{timer=setTimeout(ok,5000);})]);clearTimeout(timer);if(owned.exitCode===null)owned.kill();reader?.close();},
 };
}
