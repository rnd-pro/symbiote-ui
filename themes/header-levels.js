/**
 * Header levels: the one definition of header geometry and title type shared by the
 * default provider theme and the cascade theme, so a page looks the same before and
 * after the theme widget applies its state. Values follow the cascade theme widget;
 * density, type and heading scales apply through the --sn-theme-* knobs.
 *
 * - panel: level 1, panel chrome (layout-node and sidebar headers).
 * - pane: level 2, the first header inside a panel (list-detail headers).
 * - section: level 3, small group and section labels inside content, in sentence case.
 *
 * sn-section-header renders the pane and section levels for host content; library headers (list-detail, tree
 * panel, kanban column, source viewer) reach the same values through their family tokens.
 *
 * Component families alias the level tokens (HEADER_FAMILY_TOKENS); a host retunes a
 * level once instead of each family.
 *
 * @module symbiote-ui/themes/header-levels
 */

function density(px) {
  return `calc(${px}px * var(--sn-theme-density))`;
}

function type(px) {
  return `calc(${px}px * var(--sn-theme-type-scale))`;
}

function heading(px) {
  return `calc(${px}px * var(--sn-theme-type-scale) * var(--sn-theme-heading-scale))`;
}

export const HEADER_LEVEL_TOKENS = Object.freeze({
  '--sn-header-panel-min-height': density(28),
  '--sn-header-panel-padding': `${density(2)} ${density(4)}`,
  '--sn-header-panel-gap': density(2),
  '--sn-header-panel-title-size': heading(13),
  '--sn-header-pane-min-height': density(36),
  '--sn-header-pane-padding': `${density(8)} ${density(10)}`,
  '--sn-header-pane-gap': density(8),
  '--sn-header-pane-bg': 'var(--sn-sys-surface-raised)',
  '--sn-header-pane-title-size': heading(12),
  '--sn-header-pane-title-weight': '650',
  '--sn-header-pane-title-transform': 'none',
  '--sn-header-pane-icon-size': type(16),
  '--sn-header-section-gap': density(6),
  '--sn-header-section-title-size': heading(11),
  '--sn-header-section-title-weight': '600',
  '--sn-header-section-title-transform': 'none',
  '--sn-header-section-title-color': 'var(--sn-sys-on-surface-dim)',
  '--sn-header-section-icon-size': type(14),
});

export const HEADER_FAMILY_TOKENS = Object.freeze({
  '--sn-layout-header-min-height': 'var(--sn-header-panel-min-height)',
  '--sn-layout-header-padding': 'var(--sn-header-panel-padding)',
  '--sn-layout-header-gap': 'var(--sn-header-panel-gap)',
  '--sn-layout-header-title-size': 'var(--sn-header-panel-title-size)',
  '--sn-list-detail-header-min-height': 'var(--sn-header-pane-min-height)',
  '--sn-list-detail-compact-header-min-height': 'var(--sn-header-pane-min-height)',
  '--sn-list-detail-header-padding': 'var(--sn-header-pane-padding)',
  '--sn-list-detail-header-gap': 'var(--sn-header-pane-gap)',
  '--sn-list-detail-header-bg': 'var(--sn-header-pane-bg)',
  '--sn-list-detail-title-size': 'var(--sn-header-pane-title-size)',
  '--sn-list-detail-title-weight': 'var(--sn-header-pane-title-weight)',
  '--sn-list-detail-title-transform': 'var(--sn-header-pane-title-transform)',
  '--sn-card-title-size': 'var(--sn-header-section-title-size)',
  '--sn-card-title-weight': 'var(--sn-header-section-title-weight)',
  '--sn-tree-panel-toolbar-block-size': 'var(--sn-header-pane-min-height)',
  '--sn-tree-panel-title-size': 'var(--sn-header-section-title-size)',
  '--sn-tree-panel-title-weight': 'var(--sn-header-section-title-weight)',
  '--sn-tree-panel-title-transform': 'var(--sn-header-section-title-transform)',
  '--sn-source-header-block-size': 'var(--sn-header-pane-min-height)',
  '--sn-kanban-title-size': 'var(--sn-header-section-title-size)',
  '--sn-kanban-title-weight': 'var(--sn-header-section-title-weight)',
});

export const HEADER_TOKENS = Object.freeze({
  ...HEADER_LEVEL_TOKENS,
  ...HEADER_FAMILY_TOKENS,
});
