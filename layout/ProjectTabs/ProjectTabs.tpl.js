import { html } from '@symbiotejs/symbiote';

export default html`
<div class="tab-bar" role="tablist" ref="bar">
  <button class="tab" role="tab" ${{ '@active': 'isHomeActive', '@aria-selected': 'homeSelectedAttr', '@tabindex': 'homeTabIndexAttr', '@data-tab-id': 'homeTabIdAttr', onclick: 'onHomeClick' }}>
    <span class="material-symbols-outlined" ${{ textContent: 'homeIcon' }}></span>
    <span ${{ textContent: 'homeLabel' }}></span>
  </button>
  <div class="tab-items" itemize="tabs" item-tag="project-tab-item"></div>
  <button class="tab-add" ${{ title: 'addTitle', '@aria-label': 'addTitle', onclick: 'onAddClick', '@hidden': 'hideAdd' }}>
    <span class="material-symbols-outlined">add</span>
  </button>
  <button class="tab-add tab-list" ${{ title: 'listTitle', '@aria-label': 'listTitle', onclick: 'onListClick', '@hidden': 'hideList' }}>
    <span class="material-symbols-outlined">expand_more</span>
  </button>
  <div class="tab-filler"></div>
</div>
`;
