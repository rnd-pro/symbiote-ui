import { html } from '@symbiotejs/symbiote';

export default html`
<div class="sn-kanban-columns" ref="columns"></div>
<sn-empty-state class="sn-kanban-empty" process-inner-html="false" ref="empty" ${{ '@hidden': '!isEmpty' }}>{{emptyText}}</sn-empty-state>
`;
