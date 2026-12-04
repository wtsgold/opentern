// SPDX-License-Identifier: MIT
export type Weighted={weight:number};
export function treemap<T extends Weighted>(items:T[],width:number,height:number):Array<{item:T;x:number;y:number;width:number;height:number}>{
 if(width<=0||height<=0)return [];
 const out:Array<{item:T;x:number;y:number;width:number;height:number}>=[];
 const split=(list:T[],x:number,y:number,w:number,h:number)=>{
  if(!list.length)return;if(list.length===1){out.push({item:list[0],x,y,width:w,height:h});return;}
  const total=list.reduce((s,q)=>s+q.weight,0);let sum=list[0].weight,n=1;
  while(n<list.length-1&&Math.abs(sum+list[n].weight-total/2)<Math.abs(sum-total/2))sum+=list[n++].weight;
  const ratio=sum/total;
  if(w>=h){split(list.slice(0,n),x,y,w*ratio,h);split(list.slice(n),x+w*ratio,y,w*(1-ratio),h);}
  else{split(list.slice(0,n),x,y,w,h*ratio);split(list.slice(n),x,y+h*ratio,w,h*(1-ratio));}
 };
 split(items.filter(q=>Number.isFinite(q.weight)&&q.weight>0),0,0,width,height);return out;
}
