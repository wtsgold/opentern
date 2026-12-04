// SPDX-License-Identifier: AGPL-3.0-only
// Bounded local acknowledgement state, independent of provider fetch timestamps.
export function createReadState(initial=[]){const seen=new Set(initial.filter(x=>typeof x==='string').slice(-4000));return {has:id=>seen.has(id),mark(id){seen.delete(id);seen.add(id);while(seen.size>4000)seen.delete(seen.values().next().value);},snapshot:()=>[...seen],count:ids=>new Set(ids.filter(id=>!seen.has(id))).size};}
