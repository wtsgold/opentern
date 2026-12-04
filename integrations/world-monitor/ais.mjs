// SPDX-License-Identifier: AGPL-3.0-only
import { REGIONS } from './transport.mjs';
export function observationTime(value) {
  if(typeof value!=='string')return NaN;
  return Date.parse(value.trim().replace(' ','T').replace(/(\.\d{3})\d+/, '$1').replace(/ \+0000 UTC$/, 'Z').replace(/ UTC$/, 'Z'));
}
export function createAisMonitor({ createSocket, now=Date.now, onPosition=()=>{} }) {
  let socket, generation=0, connected=false, lastPosition=0, status='not_configured';
  const ships=new Map();
  function close() { generation++;const old=socket;socket=null;connected=false;old?.terminate();ships.clear();lastPosition=0;status='not_configured'; }
  function connect(key) {
    if(typeof key!=='string' || !/^[a-zA-Z0-9_-]{16,128}$/.test(key))throw Object.assign(new Error('Invalid AIS key'),{status:400});
    close();const current=generation;status='connecting';
    socket=createSocket('wss://stream.aisstream.io/v0/stream');
    const own=socket;
    own.on('open',()=>{
      if(generation!==current)return;
      connected=true;status='connected';
      own.send(JSON.stringify({APIKey:key,BoundingBoxes:REGIONS.map(({bounds:[w,s,e,n]})=>[[s,w],[n,e]]),FilterMessageTypes:['PositionReport','ShipStaticData','StandardClassBPositionReport','ExtendedClassBPositionReport']}));
      key=''; // Only the provider subscription needs this credential.
    });
    own.on('message',buffer=>{
      if(generation!==current || buffer.length>1024*1024)return;
      try{
        const data=JSON.parse(String(buffer));
        if(data.error || data.Error){status='provider_error';connected=false;own.terminate();return;}
        const metadata=data.MetaData ?? {}, body=data.Message?.[data.MessageType];
        const id=String(metadata.MMSI ?? body?.UserID ?? '');
        if(!/^\d{9}$/.test(id) || !body)return;
        const ship=ships.get(id) ?? {mmsi:id,name:''};
        if(data.MessageType==='ShipStaticData') {ship.shipType=body.Type;ship.name=body.Name || metadata.ShipName || ship.name;}
        else if(/PositionReport$/.test(data.MessageType)) {
          if(body.Valid===false)return;
          const lat=body.Latitude,lon=body.Longitude;
          if(!Number.isFinite(lat)||!Number.isFinite(lon)||Math.abs(lat)>90||Math.abs(lon)>180)return;
          // The receive time is not the observation time: reject old/unknown
          // messages even if a provider delivers them on a live connection.
          const timestamp=observationTime(metadata.time_utc);
          if(!Number.isFinite(timestamp)||Math.abs(now()-timestamp)>15*60_000)return;
          Object.assign(ship,{lat,lon,speed:body.Sog,timestamp,name:metadata.ShipName || ship.name,navStatus:body.NavigationalStatus});
          if(Number.isFinite(body.Type))ship.shipType=body.Type;
          lastPosition=Math.max(lastPosition,timestamp);
          onPosition({...ship});
        }
        ships.set(id,ship);
        if(ships.size>10_000)ships.delete(ships.keys().next().value);
      }catch{ /* Provider payloads never reach logs or become executable text. */ }
    });
    own.on('error',()=>{if(generation===current){status='provider_error';connected=false;}});
    own.on('close',()=>{if(generation===current){connected=false;if(status!=='provider_error')status='disconnected';}});
  }
  return {connect,close,status:()=>status,snapshot:()=>({dataAvailable:connected && lastPosition>0,snapshot:{snapshotAt:lastPosition,tankerReports:[...ships.values()].filter(s=>s.shipType>=80&&s.shipType<=89)}})};
}
