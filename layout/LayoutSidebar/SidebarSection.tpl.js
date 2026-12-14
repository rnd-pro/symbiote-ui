/**
 * SidebarSection template
 * @module symbiote-ui/layout/LayoutSidebar/SidebarSection.tpl
 */
import { html } from '@symbiotejs/symbiote';

export let sidebarSectionTemplate = html`
  <div class="sec-drag-handle" aria-hidden="true">
    <span class="material-symbols-outlined">drag_indicator</span>
  </div>
  <div class="sec-item" role="link" tabindex="0" ${{ '@data-section-id': 'sectionId', '@aria-label': 'label', title: 'label' }}>
    <span class="material-symbols-outlined sec-icon" aria-hidden="true" ${{ textContent: 'icon' }}></span>
    <span class="sec-label" ${{ textContent: 'label' }}></span>
    <span class="material-symbols-outlined sec-expand" aria-hidden="true">chevron_right</span>
  </div>
  <button
    type="button"
    class="sec-eye"
    ${{ '@aria-label': 'visibilityLabel', title: 'visibilityLabel', '@aria-pressed': 'visiblePressed' }}
  >
    <span class="material-symbols-outlined" aria-hidden="true" ${{ textContent: 'eyeIcon' }}></span>
  </button>
  <div class="sec-sub-panels" itemize="subPanels" item-tag="sidebar-sub-item"></div>
`;
