import { html } from '@symbiotejs/symbiote';

export default html`
<span class="sn-section-icon material-symbols-outlined" aria-hidden="true" ${{ textContent: 'icon', '@hidden': '!icon' }}></span>
<span class="sn-section-heading">
  <span class="sn-section-title" role="heading" ${{ textContent: 'heading', title: 'heading', '@aria-level': 'ariaLevel', '@hidden': '!heading' }}></span>
  <span class="sn-section-description" ${{ textContent: 'description', title: 'description', '@hidden': '!description' }}></span>
  <slot></slot>
</span>
<span class="sn-section-actions"><slot name="actions"></slot></span>
`;
