/**
 * LayoutSidebar template
 * @module symbiote-ui/layout/LayoutSidebar
 */
import { html } from '@symbiotejs/symbiote';

export let sidebarTemplate = html`
  <div class="sb-header">
    <button
      type="button"
      class="sb-header-btn"
      ${{ onclick: 'onToggleEditMode', '@aria-pressed': 'editPressed', '@aria-label': '@edit-label', title: '@edit-label' }}
    >
      <span class="material-symbols-outlined" aria-hidden="true">tune</span>
    </button>
    <button
      type="button"
      class="sb-header-btn sb-reset-btn"
      ${{ onclick: 'onResetAllLayouts', '@aria-label': '@reset-label', title: '@reset-label' }}
    >
      <span class="material-symbols-outlined" aria-hidden="true">restart_alt</span>
    </button>
    <div class="sb-header-spacer"></div>
    <button
      type="button"
      class="sb-header-btn"
      ${{ onclick: 'onToggle', '@aria-expanded': 'expandedState', '@aria-label': '@toggle-label', title: '@toggle-label' }}
    >
      <span class="material-symbols-outlined sb-collapse-icon" aria-hidden="true">chevron_left</span>
    </button>
  </div>

  <div class="sb-scroll">
    <div class="sb-heading" ${{ textContent: '@heading', title: '@heading' }}></div>
    <div class="sb-sections" itemize="sections" item-tag="sidebar-section"></div>
    <div class="sb-pinned" ${{ '@hidden': '!hasPinned' }}>
      <button
        type="button"
        class="sb-pinned-toggle"
        ref="pinnedToggle"
        ${{ onclick: 'onTogglePinned', '@aria-label': '@pinned-label', title: '@pinned-label' }}
      >
        <span class="material-symbols-outlined sb-pinned-icon" aria-hidden="true">expand_more</span>
        <span class="sb-pinned-label" ${{ textContent: '@pinned-label' }}></span>
      </button>
      <div class="sb-pinned-sections" itemize="pinnedSections" item-tag="sidebar-section"></div>
    </div>
  </div>
  <div class="sb-resize-handle"></div>
`;
