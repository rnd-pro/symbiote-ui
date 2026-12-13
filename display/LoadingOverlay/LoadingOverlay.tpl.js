import { html } from '@symbiotejs/symbiote';

export default html`
<div class="sn-loading-overlay">
  <div class="sn-loading-label" ${{ textContent: 'label' }}></div>
  <div class="sn-loading-phase" ${{ textContent: 'phase', '@hidden': 'failed' }}></div>
  <div class="sn-loading-track" ${{ '@hidden': 'failed' }}>
    <div class="sn-loading-bar"></div>
  </div>
  <div class="sn-loading-sub" ${{ textContent: 'sub', '@hidden': 'failed' }}></div>
  <div class="sn-loading-failed" ${{ textContent: 'failedText', '@hidden': '!failed' }}></div>
</div>
`;
