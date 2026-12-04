// SPDX-License-Identifier: AGPL-3.0-only
import { Panel } from '@/components/Panel';
export class OpenternMonitorPanel extends Panel {
  constructor(id: string) {
    const language=document.documentElement.lang;
    const labels=language==='zh-TW'?['巨鯨資金流','人物發言','Polymarket 熱門事件']:language.startsWith('zh')?['巨鲸资金流','人物发言','Polymarket 热门事件']:['Whale flows','Market voices','Polymarket events'];
    const index=['local-whales','local-social','local-polymarket'].indexOf(id);
    super({id,title:labels[index] || id,defaultRowSpan:4});
    const body=document.createElement('div');
    body.dataset.otMonitor=id;
    body.className='ot-monitor-body';
    this.setContentNodes(body);
  }
}
