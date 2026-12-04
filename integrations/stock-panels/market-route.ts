// SPDX-License-Identifier: AGPL-3.0-only
import {NextRequest,NextResponse} from 'next/server';
import {marketData} from '@/lib/wanto-market';
export const dynamic='force-dynamic';
export async function GET(req:NextRequest){
 const market=req.nextUrl.searchParams.get('market')||'us',kind=req.nextUrl.searchParams.get('kind')||'quotes',symbol=req.nextUrl.searchParams.get('symbol')||undefined;
 if(!/^(us|in|de|ca|au|sa|pl|crypto|fx)$/.test(market)||!/^(heatmap|quotes|news|profile|financials|technicals)$/.test(kind)||symbol&&!/^[A-Z0-9:.^=_-]{1,40}$/.test(symbol))return NextResponse.json({error:'无效查询'},{status:400});
 try{return NextResponse.json(await marketData(market,kind,symbol));}catch{return NextResponse.json({error:'行情数据源暂时不可用，请稍后重试。'},{status:503,headers:{'Retry-After':'60'}});}
}
