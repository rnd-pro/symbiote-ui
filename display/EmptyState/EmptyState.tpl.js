import { html } from '@symbiotejs/symbiote';

export default html`<div class="sn-empty-state-title"><slot name="title"></slot></div><slot></slot><div class="sn-empty-state-action"><slot name="action"></slot></div>`;
