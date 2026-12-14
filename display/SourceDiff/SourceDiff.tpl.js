import { html } from '@symbiotejs/symbiote';

export default html`
  <div class="sn-source-diff">
    <div class="sn-source-diff-toolbar">
      <div class="sn-source-diff-info">
        <span class="sn-source-diff-filename">{{path}}</span>
        <span class="sn-source-diff-stats" ${{ textContent: 'statsText' }}></span>
      </div>
      <div class="sn-source-diff-actions">
        <button type="button" class="sn-source-diff-mode-btn" ${{ onclick: 'onToggleLayout' }}>
          <span class="material-symbols-outlined" aria-hidden="true" ${{ textContent: 'layoutIcon' }}></span>
          <span ${{ textContent: 'layoutText' }}></span>
        </button>
        <button type="button" class="sn-source-diff-btn sn-source-diff-accept" ${{ onclick: 'onAcceptAll', '@hidden': 'readonly' }}>
          <span class="material-symbols-outlined" aria-hidden="true">check_circle</span>
          <span ${{ textContent: 'acceptAllText' }}></span>
        </button>
        <button type="button" class="sn-source-diff-btn sn-source-diff-reject" ${{ onclick: 'onRejectAll', '@hidden': 'readonly' }}>
          <span class="material-symbols-outlined" aria-hidden="true">cancel</span>
          <span ${{ textContent: 'rejectAllText' }}></span>
        </button>
        <button type="button" class="sn-source-diff-btn sn-source-diff-request" ${{ onclick: 'onRequestChanges', '@hidden': 'readonly' }}>
          <span class="material-symbols-outlined" aria-hidden="true">rate_review</span>
          <span ${{ textContent: 'requestChangesText' }}></span>
        </button>
      </div>
    </div>
    <p class="sn-source-diff-engine-note" role="status" ${{ textContent: 'engineNote', '@hidden': '!engineNote' }}></p>
    <div class="sn-source-diff-body" ${{ innerHTML: 'diffHtml', onclick: 'onBodyClick', onkeydown: 'onBodyKeydown' }}></div>
    <div class="sn-source-diff-engine"></div>
  </div>
`;
