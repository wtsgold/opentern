// SPDX-License-Identifier: AGPL-3.0-only
export function newsMarkets(item){
  const text=String(item.title || '')+' '+String(item.snippet || '');const groups=[];
  if(/\b(crypto|bitcoin|btc|ethereum|eth|usdt|usdc|stablecoins?|defi|binance|coinbase|solana|xrp|dogecoin|digital assets?)\b|加密|比特币|以太坊|稳定币|虚拟货币/i.test(text))groups.push('crypto');
  if(/\b(stocks?|shares?|equities|nasdaq|nyse|s&p|earnings|dividends?|buybacks?|IPO|corporate|CEO|revenue|merger|acquisition|nvidia|apple|microsoft|amazon|alphabet|google|tesla|broadcom|tsmc|berkshire|walmart|jpmorgan|samsung|micron)\b|股票|股市|美股|港股|A股|财报|回购|上市|收购/i.test(text)||item.tickers?.some(symbol=>!/(BTC|ETH|USDT|USDC|USD|EUR|JPY|GBP)/i.test(symbol)))groups.push('stocks');
  if(/\b(forex|currencies|currency|treasur(?:y|ies)|bond|yields?|foreign exchange|dollar index|yen|euro)\b|外汇|外匯|汇率|匯率|国债|國債|债券|債券|美元指数/i.test(text))groups.push('fx');
  if(/\b(oil|crude|gold|silver|copper|commodity|commodities|opec|natural gas|wheat|metals?)\b|石油|原油|黄金|黃金|白银|白銀|铜|大宗商品|天然气/i.test(text))groups.push('commodities');
  if(/\b(inflation|interest rates?|rate cuts?|rate hikes?|federal reserve|fed|fomc|gdp|tariffs?|sanctions?|unemployment|recession|central bank)\b|通胀|通膨|利率|关税|關稅|制裁|美联储|聯準會|央行|衰退|失业/i.test(text))groups.push('macro');
  return groups.length?groups:['other'];
}
export function filterMarketNews(items,market){return market==='all'?items:items.filter(item=>newsMarkets(item).includes(market));}
if(typeof window!=='undefined'){
  const labels={en:{title:'Market news',all:'All markets',crypto:'Crypto',stocks:'Stocks',fx:'FX / bonds',commodities:'Commodities',macro:'Macro',other:'Other'},zh:{title:'市场新闻',all:'全部市场',crypto:'加密货币',stocks:'股票',fx:'外汇／债券',commodities:'大宗商品',macro:'宏观',other:'其他'},'zh-TW':{title:'市場新聞',all:'全部市場',crypto:'加密貨幣',stocks:'股票',fx:'外匯／債券',commodities:'大宗商品',macro:'總體經濟',other:'其他'}};
  let selected=localStorage.getItem('ot-finance-news-filter') || 'all';if(!Object.hasOwn(labels.en,selected)||selected==='title')selected='all';
  window.openternNewsMarket=selected;
  document.documentElement.dataset.otNewsMarket=selected;
  window.addEventListener('opentern:news-filter',event=>{
    const detail=event.detail;if(!Array.isArray(detail?.items)||document.documentElement.dataset.variant!=='finance')return;
    detail.items=filterMarketNews(detail.items,selected);
    const panel=document.querySelector('.panel[data-panel="'+CSS.escape(detail.panelId)+'"]');panel?.classList.toggle('ot-market-empty',selected!=='all'&&!detail.items.length);
  });
  function install(){
    if(document.documentElement.dataset.variant!=='finance')return;
    const grid=document.querySelector('#panelsGrid');if(!grid)return;
    if(!document.querySelector('#ot-news-market')){
      const lang=document.documentElement.lang,copy=labels[lang==='zh-TW'?lang:lang.startsWith('zh')?'zh':'en'];
      const bar=document.createElement('label');bar.className='ot-news-market-bar';bar.append(document.createTextNode(copy.title+' '));
      const select=document.createElement('select');select.id='ot-news-market';select.setAttribute('aria-label',copy.title);
      for(const id of ['all','crypto','stocks','fx','commodities','macro','other']){const option=document.createElement('option');option.value=id;option.textContent=copy[id];select.append(option);}select.value=selected;
      select.addEventListener('change',()=>{selected=select.value;window.openternNewsMarket=selected;document.documentElement.dataset.otNewsMarket=selected;localStorage.setItem('ot-finance-news-filter',selected);window.dispatchEvent(new Event('opentern:news-market-change'));});
      bar.addEventListener('pointerdown',event=>event.stopPropagation());bar.append(select);bar.id='ot-global-market-filter';document.body.append(bar);
      const position=()=>{const r=grid.getBoundingClientRect();bar.hidden=r.width<50||r.height<20;bar.style.left=r.left+'px';bar.style.top=Math.max(40,r.top-35)+'px';bar.style.width=r.width+'px';};new ResizeObserver(position).observe(grid);window.addEventListener('resize',position);window.addEventListener('scroll',position,{passive:true});position();
    }
  }
  let scheduled=false;new MutationObserver(records=>{if(scheduled||document.querySelector('#ot-news-market')||!records.some(r=>r.addedNodes.length))return;scheduled=true;setTimeout(()=>{scheduled=false;install();},150);}).observe(document.documentElement,{childList:true,subtree:true});install();
}
