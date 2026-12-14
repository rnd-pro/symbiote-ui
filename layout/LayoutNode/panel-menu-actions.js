// Descriptors of the panel menu drawer: the built-in Layout actions, groups and their order. Built-in text comes
// from the locale catalog at call time, so a configured language or host messages apply.
import { translate } from '../../locale/index.js';

let layoutAction = (id, labelKey, titleKey, icon) => ({
  id,
  label: translate(labelKey),
  icon,
  title: translate(titleKey),
  group: 'layout',
});

// Kept as named constants for the layout contract: each is a list of [id, label key, title key, icon].
const LAYOUT_PANEL_MENU_ACTIONS = Object.freeze([
  [
    'layout:split-horizontal',
    'layout.splitHorizontal',
    'layout.splitHorizontalTitle',
    'horizontal_split',
  ],
  [
    'layout:split-vertical',
    'layout.splitVertical',
    'layout.splitVerticalTitle',
    'vertical_split',
  ],
  [
    'layout:duplicate',
    'layout.duplicate',
    'layout.duplicateTitle',
    'control_point_duplicate',
  ],
]);

const LAYOUT_REMOVABLE_PANEL_MENU_ACTIONS = Object.freeze([
  [
    'layout:remove',
    'layout.remove',
    'layout.removeTitle',
    'close',
  ],
]);

const LAYOUT_UI_PANEL_MENU_ACTIONS = Object.freeze([
  [
    'layout:close-ui-panel',
    'layout.close',
    'layout.closeUiPanelTitle',
    'close',
  ],
  [
    'layout:remove-ui-panel',
    'layout.remove',
    'layout.removeUiPanelTitle',
    'delete',
  ],
]);

const PANEL_MENU_GROUPS = Object.freeze({
  layout: {
    labelKey: 'layout.groupLayout',
    order: 10,
  },
  motion: {
    labelKey: 'layout.groupMotion',
    order: 15,
  },
  path: {
    labelKey: 'layout.groupPath',
    order: 20,
  },
  graph: {
    labelKey: 'layout.groupGraph',
    order: 30,
  },
  panel: {
    labelKey: 'layout.groupPanel',
    order: 40,
  },
});

let toActions = (list) => list.map(([id, labelKey, titleKey, icon]) => layoutAction(id, labelKey, titleKey, icon));

function getLayoutPanelViewActions({ canCollapse = false } = {}) {
  return canCollapse
    ? [
      layoutAction('layout:collapse-toggle', 'layout.collapse', 'layout.collapseTitle', 'unfold_less'),
    ]
    : [];
}

function inferPanelMenuGroup(action) {
  let id = String(action?.id || '');
  if (id.startsWith('layout:')) return 'layout';
  if (id.startsWith('path:')) return 'path';
  if (id.startsWith('graph:')) return 'graph';
  return action?.group || 'panel';
}

/**
 * @param {any} action descriptor: id, label, icon, title, active, disabled, group, groupLabel, groupOrder, rowSpan,
 * shortcut (display text such as "Ctrl+G") and keyShortcuts (aria-keyshortcuts value such as "Control+G")
 */
export function normalizePanelMenuAction(action) {
  let group = String(action.group || inferPanelMenuGroup(action));
  let groupInfo = PANEL_MENU_GROUPS[group];
  let label = action.label || action.title || action.id;
  let shortcut = action.shortcut ? String(action.shortcut) : '';
  let title = action.title || label;
  return {
    id: String(action.id),
    label,
    icon: action.icon || 'radio_button_unchecked',
    title: shortcut && !title.includes(shortcut) ? `${title} (${shortcut})` : title,
    shortcut,
    keyShortcuts: action.keyShortcuts ? String(action.keyShortcuts) : false,
    active: Boolean(action.active),
    disabled: Boolean(action.disabled),
    group,
    groupLabel: action.groupLabel || (groupInfo ? translate(groupInfo.labelKey) : group),
    groupOrder: Number.isFinite(Number(action.groupOrder)) ? Number(action.groupOrder) : groupInfo?.order ?? 50,
    rowSpan: Math.max(1, Number(action.rowSpan) || 1),
  };
}

export function groupPanelMenuActions(actions) {
  let rows = new Map();
  for (let action of actions) {
    let row = rows.get(action.group);
    if (!row) {
      row = {
        id: action.group,
        label: action.groupLabel,
        order: action.groupOrder,
        rowSpan: action.rowSpan,
        rowStyle: `--sn-layout-menu-row-span: ${action.rowSpan};`,
        actions: [],
      };
      rows.set(action.group, row);
    }
    row.rowSpan = Math.max(row.rowSpan, action.rowSpan);
    row.rowStyle = `--sn-layout-menu-row-span: ${row.rowSpan};`;
    row.actions.push(action);
  }
  return [...rows.values()].sort((a, b) => a.order - b.order || a.label.localeCompare(b.label));
}

export function getLayoutPanelMenuActions(nodeData, state = {}) {
  let actions = [
    ...getLayoutPanelViewActions(state),
    ...toActions(LAYOUT_PANEL_MENU_ACTIONS),
  ];
  if (nodeData?.panelState?.uiInvoked) return [...actions, ...toActions(LAYOUT_UI_PANEL_MENU_ACTIONS)];
  if (nodeData?.panelState?.removable === true) return [...actions, ...toActions(LAYOUT_REMOVABLE_PANEL_MENU_ACTIONS)];
  return actions;
}
