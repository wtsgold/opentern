// SPDX-License-Identifier: AGPL-3.0-only
// Fintraffic open AIS covers Finland/Baltic waters, not Iran or the whole world.
export const OPEN_AIS='https://meri.digitraffic.fi/api/ais/v1/';
export function normalizeOpenAis(data,metadata=[],now=Date.now()){
 if(!Array.isArray(data?.features))throw new Error('Invalid AIS GeoJSON');
 const names=new Map((Array.isArray(metadata)?metadata:[]).map(v=>[String(v.mmsi),v]));
 return data.features.flatMap(f=>{const p=f.properties,c=f.geometry?.coordinates,id=String(p?.mmsi??f.mmsi??''),at=p?.timestampExternal;
  if(!/^\d{9}$/.test(id)||f.geometry?.type!=='Point'||!Array.isArray(c)||!Number.isFinite(c[0])||!Number.isFinite(c[1])||Math.abs(c[0])>180||Math.abs(c[1])>90||!Number.isFinite(at)||at>now+60000||now-at>600000)return [];
  const v=names.get(id);return [{mmsi:id,lat:c[1],lon:c[0],timestamp:at,speed:Number.isFinite(p.sog)&&p.sog>=0&&p.sog<102.3?p.sog:null,navStatus:p.navStat,name:v?.name||id,shipType:v?.shipType??null,source:'Fintraffic Digitraffic',license:'CC-BY-4.0'}];
 });
}
export function createOpenAis({fetchJson,now=Date.now}){
 let cached,expires=0,pending,metadata=[],metaAt=0;
 return async()=>{if(cached&&now()<expires)return cached;if(pending)return pending;pending=(async()=>{
  try{const [positions,meta]=await Promise.allSettled([fetchJson(OPEN_AIS+'locations',{headers:{'Digitraffic-User':'Opentern/0.3.7'}}),...(now()-metaAt>86400000?[fetchJson(OPEN_AIS+'vessels',{headers:{'Digitraffic-User':'Opentern/0.3.7'}})]:[])]);
   if(meta?.status==='fulfilled'&&Array.isArray(meta.value)){metadata=meta.value;metaAt=now();}if(positions.status!=='fulfilled')throw positions.reason;
   cached={available:true,ships:normalizeOpenAis(positions.value,metadata,now()),observedAt:positions.value.dataUpdatedTime,source:'Fintraffic Digitraffic',sourceUrl:'https://www.digitraffic.fi/en/marine-traffic/',license:'CC-BY-4.0',scope:'finland_baltic'};expires=now()+120000;
  }catch(error){cached={...cached,available:false,ships:[],source:'Fintraffic Digitraffic',scope:'finland_baltic'};expires=now()+Math.min(3600000,Math.max(120000,error.retryAfterMs||0));}return cached;
 })().finally(()=>{pending=null;});return pending;};
}
