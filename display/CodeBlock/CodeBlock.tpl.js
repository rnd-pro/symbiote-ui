import { html } from '@symbiotejs/symbiote';

export default html`
  <div class="cb-toolbar" ${{'@hidden': '!toolbarVisible'}}>
    <span class="cb-lang-label" ${{
      textContent: 'languageLabel',
      '@hidden': '!languageLabel',
    }}></span>
    <button class="cb-copy-btn" type="button" aria-live="polite" ${{
      textContent: 'copyBtnText',
      '@hidden': '!copyable',
      onclick: 'copyContent',
    }}></button>
  </div>
  <div class="cb-scroll">
    <pre class="cb-gutter" bind="textContent: lineNums"></pre>
    <pre class="cb-pre"><code bind="innerHTML: highlighted"></code></pre>
    <div class="cb-flow">
      <div class="cb-md" bind="innerHTML: highlighted"></div>
    </div>
    <div class="cb-img-wrap"><img class="cb-img" bind="src: imageSrc"></div>
    <div class="cb-squiggle-layer" ${{ itemize: 'squiggles', 'item-tag': 'cb-squiggle' }}></div>
  </div>
`;
