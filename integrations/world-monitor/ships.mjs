// SPDX-License-Identifier: AGPL-3.0-only
const MINUTE=60_000;
export function distanceMeters(a,b){
  const radians=Math.PI/180,dLat=(b.lat-a.lat)*radians,dLon=(b.lon-a.lon)*radians;
  const h=Math.sin(dLat/2)**2+Math.cos(a.lat*radians)*Math.cos(b.lat*radians)*Math.sin(dLon/2)**2;
  return 6371000*2*Math.atan2(Math.sqrt(h),Math.sqrt(Math.max(0,1-h)));
}
const stamp=value=>typeof value==='number'?(value<1e12?value*1000:value):Date.parse(value);
export function createDwellTracker({now=Date.now}={}){
  let enabled=false,minMinutes=30,radiusM=250,startedAt=null,source='iran';
  const tracks=new Map();
  function configure(config){
    if(typeof config?.enabled!=='boolean')throw Object.assign(new Error('Invalid ship settings'),{status:400});
    const minutes=Number(config.minMinutes ?? minMinutes),radius=Number(config.radiusM ?? radiusM);
    const nextSource=config.source??source;if(!['iran','baltic'].includes(nextSource))throw Object.assign(new Error('Invalid AIS source'),{status:400});
    if(!Number.isFinite(minutes)||minutes<5||minutes>1440||!Number.isFinite(radius)||radius<50||radius>2000)throw Object.assign(new Error('Invalid ship settings'),{status:400});
    if(minutes!==minMinutes||radius!==radiusM||enabled!==config.enabled||nextSource!==source){tracks.clear();startedAt=config.enabled?new Date(now()).toISOString():null;}
    enabled=config.enabled;minMinutes=minutes;radiusM=radius;source=nextSource;
  }
  function observe(reports){
    if(!enabled)return;
    for(const ship of reports ?? []){
      const time=stamp(ship.timestamp);
      if(!ship.mmsi||!Number.isFinite(ship.lat)||!Number.isFinite(ship.lon)||Math.abs(ship.lat)>90||Math.abs(ship.lon)>180||!Number.isFinite(time)||time>now()+MINUTE||now()-time>10*MINUTE)continue;
      const id=String(ship.mmsi),previous=tracks.get(id);
      if(previous && time<=previous.lastAt)continue; // Polling a cached point is not another observation.
      const slow=Number.isFinite(ship.speed)&&ship.speed>=0&&ship.speed<=0.5;
      const continuous=previous && time-previous.lastAt<=10*MINUTE && distanceMeters(previous.anchor,ship)<=radiusM && slow && previous.slow;
      tracks.set(id,{...ship,mmsi:id,anchor:continuous?previous.anchor:{lat:ship.lat,lon:ship.lon},firstAt:continuous?previous.firstAt:time,lastAt:time,samples:continuous?previous.samples+1:1,slow});
    }
    for(const [id,track] of tracks)if(now()-track.lastAt>30*MINUTE)tracks.delete(id);
    while(tracks.size>10_000)tracks.delete(tracks.keys().next().value);
  }
  function snapshot(){
    const fresh=[...tracks.values()].filter(ship=>now()-ship.lastAt<=10*MINUTE);
    const stationary=fresh.filter(ship=>ship.slow&&ship.samples>=3&&ship.lastAt-ship.firstAt>=minMinutes*MINUTE).map(({anchor,slow,...ship})=>({...ship,dwellMinutes:Math.floor((ship.lastAt-ship.firstAt)/MINUTE),firstObservedAt:new Date(ship.firstAt).toISOString(),lastObservedAt:new Date(ship.lastAt).toISOString()}));
    const reported=fresh.filter(s=>s.slow&&[1,5].includes(s.navStatus)).map(({anchor,slow,...s})=>({...s,kind:'reported',dwellMinutes:null,lastObservedAt:new Date(s.lastAt).toISOString()}));
    return {enabled,source,minMinutes,radiusM,startedAt,maxGapMinutes:10,observed:fresh.length,stationaryCount:fresh.length?stationary.length:null,stationary,reported,reportedCount:fresh.length?reported.length:null,waiting:fresh.filter(s=>s.slow && s.lastAt-s.firstAt<minMinutes*MINUTE).length,scope:'Observed AIS positions in the selected region; not a global vessel census',fetchedAt:new Date(now()).toISOString()};
  }
  return {configure,observe,snapshot};
}
