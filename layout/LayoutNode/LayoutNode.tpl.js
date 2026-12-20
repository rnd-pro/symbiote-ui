import { html } from '@symbiotejs/symbiote';

export let template = html`
  <div class="panel-view" ${{ '@hidden': '!isPanel' }}>
    <div class="panel-header" ${{ '@hidden': '!panelChrome' }}>
      <div class="rail-heading">
        <button class="header-btn rail-previous-btn" aria-label="Previous panel"
          ${{ onclick: 'onRailPrevious' }}>
          <span class="material-symbols-outlined" aria-hidden="true">chevron_right</span>
        </button>
        <span class="rail-panel-title" ${{ textContent: 'panelTitle', title: 'panelTitle' }}></span>
      </div>
      <button class="header-btn type-btn" ${{ onclick: 'onTypeClick' }}>
        <span class="material-symbols-outlined panel-icon" aria-hidden="true" ${{ textContent: 'panelIcon' }}></span>
        <span class="panel-title" ${{ textContent: 'panelTitle', title: 'panelTitle' }}></span>
        <span class="material-symbols-outlined dropdown-arrow" aria-hidden="true">arrow_drop_down</span>
      </button>
      <div class="header-spacer"></div>
      <button
        class="header-btn panel-menu-toggle"
        ${{
          onclick: 'onPanelMenuToggle',
          '@hidden': '!hasPanelMenuActions',
          '@active': 'isPanelMenuOpen',
          title: 'panelMenuTitle',
          '@aria-label': 'panelMenuTitle',
          '@aria-expanded': 'panelMenuExpanded',
          '@aria-controls': 'panelMenuId',
        }}
      >
        <span class="material-symbols-outlined" aria-hidden="true">more_horiz</span>
        <span class="material-symbols-outlined" aria-hidden="true" ${{ textContent: 'panelMenuIcon' }}></span>
      </button>
      <div class="panel-actions">
        <button class="header-btn rail-next-btn" aria-label="Next panel"
          ${{ onclick: 'onRailNext' }}>
          <span class="material-symbols-outlined" aria-hidden="true">chevron_left</span>
        </button>
        <button
          class="header-btn collapse-btn"
          ${{ onclick: 'onCollapseClick', '@hidden': '!canCollapse', title: 'collapseTitle', '@aria-label': 'collapseTitle' }}
        >
          <span class="material-symbols-outlined" aria-hidden="true" ${{ textContent: 'collapseIcon' }}></span>
        </button>
        <button
          class="header-btn fullscreen-btn"
          ${{ onclick: 'onFullscreenClick', title: 'fullscreenTitle', '@aria-label': 'fullscreenTitle' }}
        >
          <span class="material-symbols-outlined" aria-hidden="true" ${{ textContent: 'fullscreenIcon' }}></span>
        </button>
        <button
          class="header-btn header-close-btn"
          ${{ onclick: 'onHeaderCloseClick', '@hidden': '!hasHeaderClose', title: 'headerCloseTitle', '@aria-label': 'headerCloseTitle' }}
        >
          <span class="material-symbols-outlined" aria-hidden="true">close</span>
        </button>
      </div>
    </div>
    <div
      class="panel-menu-drawer"
      role="group"
      ${{
        '@hidden': '!isPanelMenuOpen',
        '@id': 'panelMenuId',
        '@aria-label': 'panelMenuTitle',
        '@grouped': 'panelMenuGrouped',
      }}
    >
      <div class="panel-menu-rows" itemize="panelMenuRows">
        <template>
          <div
            class="panel-menu-row"
            ${{
              '@data-menu-group': 'id',
              '@style': 'rowStyle',
            }}
          >
            <span class="panel-menu-row-label">{{label}}</span>
            <div class="panel-menu-actions" itemize="actions">
              <template>
                <button
                  class="panel-menu-action"
                  type="button"
                  ${{
                    '@data-menu-action-id': 'id',
                    '@aria-keyshortcuts': 'keyShortcuts',
                    title: 'title',
                  }}
                >
                  <span class="material-symbols-outlined" aria-hidden="true">{{icon}}</span>
                  <span class="panel-menu-action-label">{{label}}</span>
                  <kbd class="panel-menu-action-shortcut" ${{ textContent: 'shortcut', '@hidden': '!shortcut' }}></kbd>
                </button>
              </template>
            </div>
          </div>
        </template>
      </div>
    </div>
    <div class="panel-content" ref="panelContent" ${{ '@hidden': 'isCollapsed' }}></div>
  </div>

  <div class="split-view" ${{ '@hidden': '!isSplit', '@direction': 'direction' }}>
    <div class="split-first" ref="first" ${{ '@style': 'firstStyle', '@id': 'firstPaneId' }}></div>
    <div class="split-resizer" role="separator" aria-valuemin="10" aria-valuemax="90"
      ${{
        '@tabindex': 'resizeTabIndex',
        '@aria-controls': 'firstPaneId',
        '@aria-label': 'resizeLabel',
        '@aria-orientation': 'resizeOrientation',
        '@aria-valuenow': 'resizePosition',
        onkeydown: 'onResizeKey',
      }}
    ></div>
    <div class="split-second" ref="second" ${{ '@style': 'secondStyle' }}></div>
  </div>
`;
