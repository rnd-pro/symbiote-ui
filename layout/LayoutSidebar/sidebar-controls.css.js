/**
 * Keyboard focus of the sidebar controls: the token ring drawn inside each control, because the
 * sidebar clips anything drawn outside its scroll area. A focused close button stays visible.
 * @module symbiote-ui/layout/LayoutSidebar/sidebar-controls.css
 */
import { css } from '@symbiotejs/symbiote';

export let sidebarControlStyles = css`
  layout-sidebar :is(.sb-header-btn, .sec-eye, .sub-panel-close):focus-visible {
    outline: var(--sn-sys-focus-ring-width, 2px) solid var(--sn-sys-focus-ring, var(--sn-sys-accent));
    outline-offset: calc(var(--sn-sys-focus-ring-width, 2px) * -1);
  }

  layout-sidebar .sub-panel-close:focus-visible {
    opacity: 1;
  }
`;
