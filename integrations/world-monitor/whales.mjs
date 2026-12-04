// SPDX-License-Identifier: AGPL-3.0-only
export const TOKEN_CONTRACTS={USDT:'0xdac17f958d2ee523a2206206994597c13d831ec7',USDC:'0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48'};
const nowMs=value=>typeof value==='number'?(value<1e12?value*1000:value):Date.parse(value);
const address=value=>typeof value==='string'?value:value?.hash || '';
const finite=value=>value!==null && value!=='' && value!==undefined && Number.isFinite(Number(value));
export function flowDirection(from,to,type){
  if(type && type!=='transfer')return ['mint','burn'].includes(type)?type:'other';
  if(from?.type==='exchange' && to?.type==='exchange')return from.entity===to.entity?'internal':'exchange_transfer';
  if(to?.type==='exchange')return 'exchange_in';
  if(from?.type==='exchange')return 'exchange_out';
  return 'unknown';
}
export function normalizeBlockscout(item,symbol,labels={},now=Date.now()){
  const hash=item.transaction_hash || item.hash;
  if(!/^0x[a-f0-9]{64}$/i.test(hash ?? '') || item.status==='error' || item.result==='execution reverted')return null;
  const timestamp=nowMs(item.timestamp);if(!Number.isFinite(timestamp)||timestamp>now+60_000||now-timestamp>24*3600_000)return null;
  if(symbol!=='ETH' && item.token?.address_hash?.toLowerCase()!==TOKEN_CONTRACTS[symbol])return null;
  const raw=symbol==='ETH'?item.value:item.total?.value,decimals=symbol==='ETH'?18:Number(item.total?.decimals ?? item.token?.decimals);
  if(typeof raw!=='string'||!/^\d+$/.test(raw)||!Number.isInteger(decimals)||decimals<0||decimals>36)return null;
  const amount=Number(raw)/10**decimals,rate=symbol==='ETH'?item.exchange_rate:item.token?.exchange_rate;
  const from=address(item.from).toLowerCase(),to=address(item.to).toLowerCase();
  const zero='0x'+'0'.repeat(40),type=from===zero?'mint':to===zero?'burn':'transfer';
  return {id:`ethereum:${hash}:${symbol}:${symbol==='ETH'?'native':item.log_index}`,chain:'ethereum',symbol,hash,rawAmount:raw,decimals,amount,valueUsd:finite(rate)?amount*Number(rate):null,
    from,to,fromOwner:labels[from] || null,toOwner:labels[to] || null,direction:flowDirection(labels[from],labels[to],type),type,timestamp:new Date(timestamp).toISOString(),status:'confirmed',source:'Blockscout public sample',url:'https://eth.blockscout.com/tx/'+hash};
}
export function normalizeBtc(tx,receivedAt){
  if(!/^[a-f0-9]{64}$/i.test(tx.hash ?? tx.txid ?? ''))return null;
  const outputs=tx.out ?? tx.vout ?? [];
  // Gross outputs include change. They are not a verified payment amount.
  const raw=outputs.length?outputs.reduce((sum,o)=>sum+(Number(o.value)||0),0):Number(tx.value);
  if(!Number.isFinite(raw)||raw<=0)return null;
  const hash=tx.hash || tx.txid;
  return {id:'bitcoin:'+hash,chain:'bitcoin',symbol:'BTC',hash,amount:raw/1e8,rawAmount:String(raw),decimals:8,valueUsd:null,from:'',to:'',fromOwner:null,toOwner:null,direction:'unknown',type:'transfer',timestamp:tx.time?new Date(tx.time*1000).toISOString():null,receivedAt:new Date(receivedAt).toISOString(),status:'unconfirmed',source:'Blockchain.com unconfirmed stream',amountKind:'gross_outputs_including_change',url:'https://mempool.space/tx/'+hash};
}
export function normalizeWhaleAlert(alert,now=Date.now()){
  if(alert.type && alert.type!=='alert')return [];
  const transaction=alert.transaction,hash=transaction?.hash,chain=String(alert.blockchain || '').toLowerCase();
  if(!hash || !/^[a-z0-9]+$/i.test(hash)||!['bitcoin','ethereum'].includes(chain))return [];
  const timestamp=nowMs(alert.timestamp);if(!Number.isFinite(timestamp)||timestamp>now+60_000||now-timestamp>24*3600_000)return [];
  // Entity roles come from the structured transaction owners, never name guesses.
  const owner=values=>Array.isArray(values)&&values.length>0&&values.every(v=>v.owner_type==='exchange'&&v.owner&&v.owner===values[0].owner)?{type:'exchange',entity:String(values[0].owner)}:null;
  return (alert.amounts ?? []).filter(a=>['BTC','ETH','USDT','USDC'].includes(String(a.symbol).toUpperCase()) && (chain!=='bitcoin'||String(a.symbol).toUpperCase()==='BTC') && finite(a.amount)).map((a,index)=>({
    id:`${chain}:${hash}:${String(a.symbol).toUpperCase()}:${index}`,chain,symbol:String(a.symbol).toUpperCase(),hash,amount:Number(a.amount),valueUsd:finite(a.value_usd)?Number(a.value_usd):null,
    from:String(alert.from || ''),to:String(alert.to || ''),...(()=>{const subs=(transaction.sub_transactions ?? []).filter(s=>String(s.symbol).toUpperCase()===String(a.symbol).toUpperCase());const fromOwner=subs.length===1?owner(subs[0].inputs):null,toOwner=subs.length===1?owner(subs[0].outputs):null;return {fromOwner,toOwner,direction:flowDirection(fromOwner,toOwner,alert.transaction_type)};})(),type:alert.transaction_type || 'transfer',timestamp:new Date(timestamp).toISOString(),status:'provider_reported',source:'Whale Alert',url:chain==='bitcoin'?'https://mempool.space/tx/'+hash:'https://eth.blockscout.com/tx/'+hash}));
}

export function createWhaleService({fetchJson,createSocket,now=Date.now}){
  const rows=new Map(),labels={};let enabled=false,minimumUsd=1_000_000,minimumBtc=100,btcSocket=null,paidSocket=null,paidStatus='not_configured',btcStatus='off',pending=null,next=0,startedAt=null;
  let coverage=[],paidGeneration=0;
  function add(row){
    if(!row || !(row.valueUsd!==null?row.valueUsd>=minimumUsd:row.symbol==='BTC'&&row.amount>=minimumBtc))return;
    for(const [id,previous] of rows)if(previous.chain===row.chain&&previous.hash===row.hash&&previous.symbol===row.symbol&&previous.source!==row.source){if(previous.source==='Whale Alert')return;if(row.source==='Whale Alert')rows.delete(id);}
    rows.set(row.id,row);while(rows.size>2000)rows.delete(rows.keys().next().value);
  }
  function close(){enabled=false;paidGeneration++;btcSocket?.terminate();paidSocket?.terminate();btcSocket=paidSocket=null;btcStatus='off';paidStatus='not_configured';}
  function configure(config){
    if(typeof config?.enabled!=='boolean')throw Object.assign(new Error('Invalid whale settings'),{status:400});
    if(config.key && (typeof config.key!=='string'||!/^[a-z0-9_-]{16,200}$/i.test(config.key)))throw Object.assign(new Error('Invalid provider key'),{status:400});
    const usd=Number(config.minimumUsd??minimumUsd),btc=Number(config.minimumBtc??minimumBtc),updatedLabels={};
    if(!Number.isFinite(usd)||usd<100000||usd>1e12||!Number.isFinite(btc)||btc<1||btc>1e6)throw Object.assign(new Error('Invalid threshold'),{status:400});
    if(config.labels){if(!Array.isArray(config.labels)||config.labels.length>200)throw Object.assign(new Error('Invalid labels'),{status:400});for(const item of config.labels){if(!item||!/^0x[a-f0-9]{40}$/i.test(item.address)||typeof item.entity!=='string'||!item.entity.trim()||item.entity.length>80)throw Object.assign(new Error('Invalid label'),{status:400});updatedLabels[item.address.toLowerCase()]={type:'exchange',entity:item.entity,source:'user supplied'};}}
    minimumUsd=usd;minimumBtc=btc;if(config.labels){for(const key of Object.keys(labels))delete labels[key];Object.assign(labels,updatedLabels);}
    if(!config.enabled){close();return;}
    enabled=true;startedAt ??=new Date(now()).toISOString();next=0;
    if(!btcSocket){btcStatus='connecting';btcSocket=createSocket('wss://ws.blockchain.info/inv');const own=btcSocket;
      own.on('open',()=>{if(own!==btcSocket)return;btcStatus='connected';own.send('{"op":"unconfirmed_sub"}');});
      own.on('message',bytes=>{if(own!==btcSocket||bytes.length>1024*1024)return;try{const data=JSON.parse(String(bytes));if(data.op==='utx')add(normalizeBtc(data.x,now()));}catch{}});
      own.on('error',()=>{if(own===btcSocket)btcStatus='provider_error';});own.on('close',()=>{if(own===btcSocket){btcStatus='disconnected';btcSocket=null;}});
    }
    if(config.key){
      if(typeof config.key!=='string'||!/^[a-z0-9_-]{16,200}$/i.test(config.key))throw Object.assign(new Error('Invalid provider key'),{status:400});
      paidGeneration++;const generation=paidGeneration;paidSocket?.terminate();paidStatus='connecting';
      paidSocket=createSocket('wss://leviathan.whale-alert.io/ws?api_key='+encodeURIComponent(config.key));const own=paidSocket;
      own.on('open',()=>{if(generation!==paidGeneration)return;own.send(JSON.stringify({type:'subscribe_alerts',id:'opentern-local',blockchains:['bitcoin','ethereum'],symbols:['BTC','ETH','USDT','USDC'],min_value_usd:minimumUsd}));});
      own.on('message',bytes=>{if(generation!==paidGeneration||bytes.length>1024*1024)return;try{const data=JSON.parse(String(bytes));if(data.type==='subscribed_alerts')paidStatus='connected';else if(data.type==='error'||data.error){paidStatus='provider_error';own.terminate();}else for(const row of normalizeWhaleAlert(data,now()))add(row);}catch{}});
      own.on('error',()=>{if(generation===paidGeneration)paidStatus='provider_error';});own.on('close',()=>{if(generation===paidGeneration&&paidStatus!=='provider_error')paidStatus='disconnected';});
    }
  }
  async function poll(){
    if(!enabled||now()<next)return;
    if(pending)return pending;
    pending=(async()=>{
      const sources=[['ETH','https://eth.blockscout.com/api/v2/transactions?filter=validated'],...Object.entries(TOKEN_CONTRACTS).map(([s,a])=>[s,'https://eth.blockscout.com/api/v2/tokens/'+a+'/transfers'])];
      const result=[];let retry=60_000;
      // Sequential calls stay below the public provider's per-client budget.
      for(const [symbol,url] of sources){try{const data=await fetchJson(url);if(!Array.isArray(data.items))throw new Error();for(const item of data.items)add(normalizeBlockscout(item,symbol,labels,now()));result.push({symbol,available:true,observed:data.items.length,partial:true,hasMore:Boolean(data.next_page_params),oldestAt:data.items.at(-1)?.timestamp || null,newestAt:data.items[0]?.timestamp || null});}catch(error){result.push({symbol,available:false,partial:true});if(error.status===429){retry=Math.min(3600_000,Math.max(60_000,error.retryAfterMs||300_000));for(const [remaining] of sources.slice(result.length))result.push({symbol:remaining,available:false,partial:true});break;}}}
      coverage=result;next=now()+retry;
    })().finally(()=>{pending=null;});return pending;
  }
  function snapshot(){
    const selected=[...rows.values()].filter(r=>now()-Date.parse(r.timestamp||r.receivedAt)<24*3600_000 && (r.valueUsd!==null?r.valueUsd>=minimumUsd:r.symbol==='BTC'&&r.amount>=minimumBtc)).sort((a,b)=>Date.parse(b.timestamp||b.receivedAt)-Date.parse(a.timestamp||a.receivedAt));
    const totals={};for(const row of selected){if(!['exchange_in','exchange_out'].includes(row.direction)||row.valueUsd===null)continue;totals[row.symbol]??={inUsd:0,outUsd:0};totals[row.symbol][row.direction==='exchange_in'?'inUsd':'outUsd']+=row.valueUsd;}
    return {enabled,minimumUsd,minimumBtc,startedAt,btcStatus,paidStatus,coverage,partial:true,rows:selected.slice(0,300),totals,labels:Object.entries(labels).map(([address,item])=>({address,entity:item.entity})),fetchedAt:new Date(now()).toISOString()};
  }
  return {configure,poll,snapshot,close};
}
