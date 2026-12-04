// SPDX-License-Identifier: AGPL-3.0-only
let dictionary={},scheduled=false;
function translateTitles(){
  for(const label of document.querySelectorAll('.panel-title')){
    const original=label.textContent?.trim();if(!original||/[\u3400-\u9fff]/u.test(original))continue;
    const translated=dictionary[original.toLowerCase()];if(!translated||translated===original)continue;
    label.textContent=translated+' · '+original;label.title=translated+' / '+original;
  }
}
fetch('/opentern-panel-titles').then(response=>response.json()).then(data=>{dictionary=data;translateTitles();}).catch(()=>{});
new MutationObserver(records=>{if(scheduled||!records.some(record=>record.target.closest?.('.panel-title')||record.target.parentElement?.closest('.panel-title')||[...record.addedNodes].some(node=>node.nodeType===1&&(node.matches?.('.panel-title')||node.querySelector?.('.panel-title')))))return;scheduled=true;setTimeout(()=>{scheduled=false;translateTitles();},150);}).observe(document.documentElement,{childList:true,characterData:true,subtree:true});
