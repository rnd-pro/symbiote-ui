import { html } from '@symbiotejs/symbiote';

export default html`
  <sn-progress-bar
    class="sn-async-progress"
    indeterminate
    aria-hidden="true"
    ${{ '@hidden': '!showProgress' }}></sn-progress-bar>
  <sn-banner
    class="sn-async-notice"
    process-inner-html="false"
    ${{ '@hidden': '!showNotice', '@variant': 'noticeVariant' }}>
    <span class="sn-async-text" ${{ textContent: 'noticeText' }}></span>
    <span class="sn-async-detail" ${{ textContent: 'errorText', '@hidden': '!errorText' }}></span>
    <sn-button
      class="sn-async-retry"
      size="sm"
      process-inner-html="false"
      ${{ '@hidden': '!retryText', onclick: 'onRetry' }}>
      <span ${{ textContent: 'retryText' }}></span>
    </sn-button>
  </sn-banner>
  <div class="sn-async-placeholder" aria-hidden="true" ${{ '@hidden': '!showPlaceholder' }}>
    <slot name="placeholder">
      <sn-skeleton></sn-skeleton>
      <sn-skeleton></sn-skeleton>
      <sn-skeleton></sn-skeleton>
    </slot>
  </div>
  <sn-empty-state
    class="sn-async-message"
    role="region"
    process-inner-html="false"
    ${{ '@hidden': '!showMessage', '@variant': 'messageVariant' }}>
    <span class="sn-async-text" ${{ textContent: 'messageText' }}></span>
    <span class="sn-async-detail" ${{ textContent: 'messageDetail', '@hidden': '!messageDetail' }}></span>
    <sn-button
      slot="action"
      class="sn-async-retry"
      process-inner-html="false"
      ${{ '@hidden': '!showMessageRetry', onclick: 'onRetry' }}>
      <span ${{ textContent: 'retryText' }}></span>
    </sn-button>
  </sn-empty-state>
  <slot></slot>
  <div class="sn-async-status" role="status" ${{ textContent: 'statusText' }}></div>
`;
