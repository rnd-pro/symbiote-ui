import { html } from '@symbiotejs/symbiote';

export let template = html`
  <div class="layout-root" ref="root"></div>
  <nav class="mobile-panel-rail" ref="mobilePanelRail" aria-label="Panel navigation" hidden></nav>
  <button
    class="layout-drawer-backdrop"
    type="button"
    ${{ onclick: 'onDrawerBackdropClick', '@aria-label': 'drawerBackdropLabel' }}
  ></button>
  <panel-menu ref="menu"></panel-menu>

  <!-- Native R2 rails: collapsed drawer panels render as their own
    layout-node surfaces. No synthetic launcher or rail-stack buttons. -->

  <!-- Fullscreen tab bar (hidden by default) -->
  <div class="fullscreen-tab-bar" ${{ '@hidden': '!hasFullscreenTabs' }}>
    <div class="tab-list" itemize="tabItems">
      <template>
        <button
          class="fullscreen-tab"
          ${{
            onclick: '^onTabClick',
            '@data-panel-id': 'panelId',
            '@active': 'isActive',
          }}
        >
          <span class="material-symbols-outlined">{{icon}}</span>
          <span>{{title}}</span>
        </button>
      </template>
    </div>
    <div class="tab-filler"></div>
  </div>
`;
