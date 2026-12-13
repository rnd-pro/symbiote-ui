/**
 * LayoutSidebar template
 * @module symbiote-ui/layout/LayoutSidebar
 */
import { html } from '@symbiotejs/symbiote';

export let sidebarTemplate = html`
  <div class="sb-header">
    <button class="sb-header-btn" ${{ onclick: 'onToggleEditMode' }}>
      <span class="material-symbols-outlined">tune</span>
    </button>
    <button
      class="sb-header-btn sb-reset-btn"
      ${{ onclick: 'onResetAllLayouts', title: 'resetAllTitle' }}
    >
      <span class="material-symbols-outlined">restart_alt</span>
    </button>
    <div class="sb-header-spacer"></div>
    <button class="sb-header-btn" ${{ onclick: 'onToggle' }}>
      <span class="material-symbols-outlined sb-collapse-icon">chevron_left</span>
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
        <span class="material-symbols-outlined sb-pinned-icon">expand_more</span>
        <span class="sb-pinned-label" ${{ textContent: '@pinned-label' }}></span>
      </button>
      <div class="sb-pinned-sections" itemize="pinnedSections" item-tag="sidebar-section"></div>
    </div>
  </div>
  <div class="sb-resize-handle"></div>
`;
