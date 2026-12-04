// SPDX-License-Identifier: AGPL-3.0-only
const GROUPS=new Set(['tech','finance','ceo20','leaders','fed']);
const mentions=(text,term)=>Boolean(term)&&new RegExp('(?<![\\p{L}\\p{N}_])'+term.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'(?![\\p{L}\\p{N}_])','iu').test(text);
const TOPICS=[
  {id:'rates',pattern:/\b(rate cuts?|rate hikes?|interest rates?|inflation|fed|fomc|monetary|treasury|yield|recession)\b|利率|降息|加息|通胀|美联储|衰退/i,assets:['USD','bonds','stocks']},
  {id:'crypto',pattern:/\b(bitcoin|btc|ethereum|eth|stablecoin|usdt|usdc|crypto|blockchain|digital assets?|doge)\b|比特币|以太坊|加密货币|稳定币/i,assets:['BTC','ETH','crypto']},
  {id:'trade',pattern:/\b(tariff|sanction|export control|trade deal|trade war|import ban)\b|关税|制裁|出口管制|贸易战/i,assets:['USD','stocks','commodities']},
  {id:'energy',pattern:/\b(oil|opec|crude|hormuz|pipeline|natural gas|energy supply)\b|石油|原油|霍尔木兹|天然气/i,assets:['oil','gas']},
  {id:'technology',pattern:/\b(artificial intelligence|AI|chip|semiconductor|GPU|data center|quantum|cybersecurity)\b|人工智能|芯片|半导体|算力|量子/i,assets:['technology','semiconductors']},
  {id:'corporate',pattern:/\b(earnings|guidance|buyback|acquisition|merger|revenue|profit|bankruptcy|IPO|layoffs?)\b|财报|盈利|回购|收购|破产|裁员/i,assets:['stocks']},
  {id:'conflict',pattern:/\b(ceasefire|missile|war|blockade|invasion|airstrike)\b|停火|导弹|战争|封锁|空袭/i,assets:['oil','gold','stocks']},
];
export function classifyStatement(text){const matches=TOPICS.filter(topic=>topic.pattern.test(text));return {topics:matches.map(x=>x.id),assets:[...new Set(matches.flatMap(x=>x.assets))],relevant:matches.length>0,method:'keyword_match_not_causal_impact'};}
export function defaultProfiles(registry){
  const list=[...registry.companies.map(company=>({group:'ceo20',name:company.ceo,company:company.company,handle:company.handle,kind:company.kind,source:company.source})),...registry.profiles];
  return list.map(p=>({...p,enabled:Boolean(p.handle)}));
}
export function validateProfiles(profiles){
  if(!Array.isArray(profiles)||profiles.length>300)throw Object.assign(new Error('Invalid watchlist'),{status:400});
  return profiles.map(p=>{
    const handle=String(p.handle ?? '').replace(/^@/,'');
    if(!GROUPS.has(p.group)||typeof p.name!=='string'||p.name.length>100||(!/^[a-z0-9_]{1,15}$/i.test(handle)&&handle!==''))throw Object.assign(new Error('Invalid watchlist'),{status:400});
    return {group:p.group,name:p.name,handle,kind:['person','organization'].includes(p.kind)?p.kind:'user_supplied',enabled:p.enabled!==false&&Boolean(handle),accountId:typeof p.accountId==='string'&&/^\d+$/.test(p.accountId)?p.accountId:'',company:typeof p.company==='string'?p.company.slice(0,100):'',source:typeof p.source==='string'&&/^https?:\/\//.test(p.source)?p.source.slice(0,500):''};
  });
}
export function normalizeXResponse(data,profiles,now=Date.now()){
  if(data.errors?.length && !data.data)throw new Error('X response unavailable');
  const users=new Map((data.includes?.users ?? []).map(user=>[user.id,user]));
  const allowed=new Map(profiles.filter(p=>p.enabled).map(p=>[p.handle.toLowerCase(),p]));
  return (data.data ?? []).flatMap(post=>{
    const user=users.get(post.author_id),profile=allowed.get(user?.username?.toLowerCase());
    const at=Date.parse(post.created_at);
    if(!profile||profile.accountId&&profile.accountId!==post.author_id||!/^\d+$/.test(post.id)||typeof post.text!=='string'||!Number.isFinite(at)||at>now+60_000||now-at>7*86400_000)return [];
    return [{id:'x:'+post.id,accountId:post.author_id,handle:user.username,name:user.name || profile.name,group:profile.group,kind:profile.kind,text:post.text.slice(0,12000),timestamp:new Date(at).toISOString(),url:'https://x.com/'+user.username+'/status/'+post.id,source:'X API original post',...classifyStatement(post.text)}];
  });
}
export function parseCompanyRanking(html,registry){
  const names=[...html.matchAll(/class="company-name"[^>]*>([^<]+)/g)].map(m=>m[1].trim());
  const codes=[...html.matchAll(/class="company-code"[^>]*>([\s\S]*?)<\/div>/g)].map(m=>m[1].replace(/<[^>]*>/g,'').trim());
  if(names.length<20||codes.length!==names.length)throw new Error('Ranking format changed');
  const known=new Map(registry.companies.map(c=>[c.ticker,c]));
  return names.slice(0,20).map((name,index)=>({...known.get(codes[index]),rank:index+1,company:name,ticker:codes[index],...(known.has(codes[index])?{}:{ceo:'',handle:'',kind:'unconfirmed',source:registry.rankingSource})}));
}
export function createSocialService({fetchJson,news,registry,ranking,now=Date.now,initialProfiles,onProfiles}){
  let profiles=initialProfiles?validateProfiles(initialProfiles):defaultProfiles(registry),key='',status='not_configured',next=0,pending=null,batch=0,more=false,lastRead=null,enabled=false;
  const rows=new Map(),checked=new Map();
  function configure(config){
    if(!config||typeof config!=='object')throw Object.assign(new Error('Invalid settings'),{status:400});
    const nextProfiles=config.profiles?validateProfiles(config.profiles).map(p=>{const previous=profiles.find(old=>old.handle.toLowerCase()===p.handle.toLowerCase()&&old.name===p.name);return previous?{...previous,...p,accountId:previous.accountId||p.accountId,company:p.company||previous.company,source:p.source||previous.source}:p;}):profiles;
    if(config.key!==undefined&&(typeof config.key!=='string'||config.key.length>3000||(/[\s\r\n]/.test(config.key))))throw Object.assign(new Error('Invalid X credential'),{status:400});
    if(config.enabled!==undefined&&typeof config.enabled!=='boolean')throw Object.assign(new Error('Invalid status'),{status:400});
    const nextEnabled=config.enabled??enabled,nextKey=config.key??key;
    if(nextEnabled&&!nextKey)throw Object.assign(new Error('X API key required'),{status:400});
    if(config.profiles){profiles=nextProfiles;batch=0;onProfiles?.(profiles);}
    key=nextKey;enabled=nextEnabled;
    if(!enabled){key='';status='not_configured';}else status='ready';next=0;
  }
  async function poll(){
    if(!enabled||!key||now()<next)return;
    if(pending)return pending;
    pending=(async()=>{
      const unique=[...new Map(profiles.filter(p=>p.enabled).map(p=>[p.handle.toLowerCase(),p])).values()];
      const groups=Array.from({length:Math.ceil(unique.length/10)},(_,i)=>unique.slice(i*10,i*10+10));
      if(!groups.length){status='empty_watchlist';return;}
      const selection=groups[batch%groups.length];batch=(batch+1)%groups.length;
      const params=new URLSearchParams({query:'('+selection.map(p=>'from:'+p.handle).join(' OR ')+') -is:retweet',max_results:'10',sort_order:'recency','tweet.fields':'created_at,author_id,lang','expansions':'author_id','user.fields':'username,name'});
      next=now()+120_000;
      try{
        const data=await fetchJson('https://api.x.com/2/tweets/search/recent?'+params,{headers:{authorization:'Bearer '+key}});
        for(const row of normalizeXResponse(data,profiles,now()))rows.set(row.id,row);
        for(const profile of profiles)if(!profile.accountId){const user=data.includes?.users?.find(u=>u.username?.toLowerCase()===profile.handle.toLowerCase());if(user)profile.accountId=user.id;}
        onProfiles?.(profiles);
        for(const profile of selection)checked.set(profile.handle.toLowerCase(),new Date(now()).toISOString());
        while(rows.size>1000)rows.delete(rows.keys().next().value);
        more=Boolean(data.meta?.next_token);status='connected';lastRead=new Date(now()).toISOString();
      }catch(error){status=error.status===429?'rate_limited':error.status===401||error.status===403?'authentication_failed':'provider_error';if(status==='authentication_failed')enabled=false;next=now()+15*60_000;}
    })().finally(()=>{pending=null;});return pending;
  }
  let media=[],mediaAt=0,mediaPending,rankAt=0,rankError=false;
  async function pollNews(){
    if(now()-mediaAt<5*60_000)return;
    if(mediaPending)return mediaPending;
    mediaPending=(async()=>{try{
      const jobs=await Promise.allSettled([news(),...(ranking&&now()-rankAt>6*3600_000?[ranking()]:[])]);
      if(jobs[1]){rankAt=now();try{if(jobs[1].status!=='fulfilled')throw new Error();registry.companies=parseCompanyRanking(jobs[1].value,registry);rankError=false;}catch{rankError=true;}}
      if(jobs[0].status!=='fulfilled')throw new Error();const data=jobs[0].value;const seen=new Set();
      const items=Object.values(data.categories ?? {}).flatMap(bucket=>bucket.items ?? []);
      media=items.flatMap(item=>{
        const at=typeof item.publishedAt==='number'?item.publishedAt:Date.parse(item.publishedAt);
        if(!Number.isFinite(at)||now()-at>48*3600_000||seen.has(item.link)||!/^https?:\/\//.test(item.link))return [];
        const title=String(item.title || '');const people=profiles.filter(p=>mentions(title,p.name)||mentions(title,p.company));
        if(!people.length)return [];seen.add(item.link);
        return [{id:'media:'+item.link,name:people.map(p=>mentions(title,p.name)?p.name:p.company).slice(0,3).join(' / '),group:people[0].group,text:title,timestamp:new Date(at).toISOString(),url:item.link,source:String(item.source||'News'),secondHand:true,...classifyStatement(title)}];
      }).sort((a,b)=>Date.parse(b.timestamp)-Date.parse(a.timestamp)).slice(0,50);mediaAt=now();
    }catch{mediaAt=now()-4*60_000;}})().finally(()=>{mediaPending=null;});return mediaPending;
  }
  function snapshot(){return {enabled,status,profiles,registry:{asOf:registry.asOf,rankingRetrievedAt:rankAt?new Date(rankAt).toISOString():null,rankingStale:rankError,rankingSource:registry.rankingSource,companies:registry.companies},checked:[...checked].map(([handle,at])=>({handle,at})),lastRead,nextReadAt:enabled?new Date(next).toISOString():null,partial:true,hasMore:more,maxPostsPerRequest:10,intervalSeconds:120,rows:[...rows.values()].filter(r=>now()-Date.parse(r.timestamp)<7*86400_000).sort((a,b)=>Date.parse(b.timestamp)-Date.parse(a.timestamp)),media,mediaAt:mediaAt?new Date(mediaAt).toISOString():null};}
  return {configure,poll,pollNews,snapshot,close:()=>{key='';enabled=false;status='not_configured';}};
}
