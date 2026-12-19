/**
 * @fileoverview LayoutNode - Universal recursive layout node
 * Renders panel or split based on node type.
 * Split nodes recursively create child LayoutNodes.
 * Panels expose explicit fold-down actions for split/remove operations.
 */

import Symbiote from '@symbiotejs/symbiote';
import { ensureMaterialSymbols } from '../../icons/MaterialSymbols.js';
import { template } from './LayoutNode.tpl.js';
import { styles } from './LayoutNode.css.js';
import { translate } from '../../locale/index.js';
import { resumeLayoutSubtree, suspendLayoutSubtree } from './../lifecycle.js';
import * as LayoutTree from './../LayoutTree.js';
import { getLayoutPanelMenuActions, groupPanelMenuActions, normalizePanelMenuAction } from './panel-menu-actions.js';

const LAYOUT_NODE_ICONS = [
  'arrow_drop_down',
  'chevron_left',
  'chevron_right',
  'dashboard',
  'expand_less',
  'expand_more',
  'fullscreen',
  'fullscreen_exit',
  'keyboard_arrow_down',
  'keyboard_arrow_up',
  'more_horiz',
  'close',
  'delete',
  'call_split',
  'horizontal_split',
  'vertical_split',
  'control_point_duplicate',
  'unfold_less',
];

export class LayoutNode extends Symbiote {
  /** @type {{ panelType: string, actions: Array<object> } | null} the actions the panel itself set, for its type */
  _panelMenuActions = null;

  init$ = {

    nodeData: null,


    nodeType: 'panel',
    isPanel: true,
    isSplit: false,
    direction: 'horizontal',
    ratio: 0.5,
    panelType: 'default',
    nodeId: '',


    panelTitle: 'Panel',
    panelIcon: 'dashboard',
    panelChrome: true,
    panelMenuActions: [],
    panelMenuRows: [],
    hasPanelMenuActions: false,
    isPanelMenuOpen: false,
    panelMenuExpanded: 'false',
    panelMenuGrouped: false,
    panelMenuId: '',
    panelMenuIcon: 'keyboard_arrow_down',
    panelMenuTitle: translate('layout.panelActions'),
    layoutImportance: 50,
    layoutMinInlineSize: 220,
    layoutMinBlockSize: 160,
    layoutCollapsePolicy: 'auto',
    layoutOverflowPolicy: 'collapse',
    layoutMobileDock: 'auto',


    isCollapsed: false,
    canCollapse: true,
    collapseDirection: 'vertical',
    collapseSlot: 'first',
    collapseIcon: 'expand_less',
    savedRatio: 0.5,
    isFullscreen: false,
    fullscreenIcon: 'fullscreen',
    hasHeaderClose: false,
    collapseTitle: translate('layout.collapse'),
    fullscreenTitle: translate('layout.fullscreen'),
    headerCloseTitle: translate('layout.close'),


    firstStyle: '',
    secondStyle: '',
    firstPaneId: 'sn-pane-' + LayoutTree.generateId(),
    resizeLabel: translate('layout.groupLayout'),
    resizeOrientation: 'vertical',
    resizePosition: 50,
    resizeTabIndex: '-1',
    onResizeKey: event => this.#resizeByKey(event),


    hasLayoutPeers: false,
    peerCollapseDirection: 'horizontal',
    peerCollapseSlot: 'first',
    peerCollapseGroup: '',


    onTypeClick: (e) => this._showTypeMenu(e),
    onPanelMenuToggle: () => this._togglePanelMenu(),
    onCollapseClick: () => this._toggleCollapse(),
    onRailPrevious: () => this.#navigateRail(-1),
    onRailNext: () => this.#navigateRail(1),
    onExpandClick: () => this._toggleCollapse(),
    onFullscreenClick: () => this._toggleFullscreen(),
    onHeaderCloseClick: () => this._closePanel(),
  };

  renderCallback() {
    ensureMaterialSymbols(LAYOUT_NODE_ICONS);

    this.sub('nodeData', (data) => {
      if (!data) return;

      this.$.nodeType = data.type || 'panel';
      this.$.isPanel = this.$.nodeType === 'panel';
      this.$.isSplit = this.$.nodeType === 'split';
      this.$.direction = data.direction || 'horizontal';
      this.$.ratio = data.ratio || 0.5;
      this.$.panelType = data.panelType || 'default';
      this.$.nodeId = data.id || '';
      this.$.panelMenuId = data.id ? `sn-panel-menu-${data.id}` : '';
      this._syncBehaviorInfo(data);


      if (data.type === 'panel') {
        this.$.isCollapsed = data.collapsed || false;
        this.toggleAttribute('collapsed', this.$.isCollapsed);
        this.toggleAttribute('auto-collapsed', data.autoCollapsed || false);
        this._syncCollapsePresentation();
      }

      this._updateStyles();
      this._updatePanelInfo();
      this._renderNode(data);
    });


    this.sub('^panelTypes', () => {
      this._updatePanelInfo();
    });


    this.sub('panelType', () => {
      this._updatePanelInfo();
    });

    this.sub('isPanelMenuOpen', (open) => {
      this.$.panelMenuExpanded = open ? 'true' : 'false';
    });
  }

  initCallback() {
    this.addEventListener('panel-menu-actions', this._onPanelMenuActions);
    this.addEventListener('click', this._onPanelMenuClick);
    this.addEventListener('pointerdown', this._onSplitResizerPointerDown);
    this.addEventListener('keydown', this._onPanelMenuKeydown);
  }

  connectedCallback() {
    super.connectedCallback?.();
    // Symbiote runs initCallback once per instance, but a layout-node can be
    // re-parented in the DOM (disconnect + reconnect) by layout re-rendering
    // such as _ensureChildNode reusing a node from another container. The
    // disconnectedCallback removes these listeners on the way out; re-register
    // them on the way back in, or the split resizer and the panel menu go
    // permanently dead after any move.
    this.addEventListener('panel-menu-actions', this._onPanelMenuActions);
    this.addEventListener('click', this._onPanelMenuClick);
    this.addEventListener('pointerdown', this._onSplitResizerPointerDown);
    this.addEventListener('keydown', this._onPanelMenuKeydown);
  }

  disconnectedCallback() {
    this.removeEventListener('panel-menu-actions', this._onPanelMenuActions);
    this.removeEventListener('click', this._onPanelMenuClick);
    this.removeEventListener('pointerdown', this._onSplitResizerPointerDown);
    this.removeEventListener('keydown', this._onPanelMenuKeydown);
    super.disconnectedCallback?.();
  }

  destroyCallback() {
    this._cancelPanelMenuActionStateSync();
    super.destroyCallback?.();
  }

  _updateStyles() {
    let dir = this.$.direction;
    let data = this.$.nodeData;
    let ratio = Number.isFinite(data?.[LayoutTree.RUNTIME_SPLIT_RATIO])
      ? data[LayoutTree.RUNTIME_SPLIT_RATIO]
      : this.$.ratio;


    // A child sizes to the collapsed rail not only when it is a collapsed leaf,
    // but also when its whole sub-tree is collapsed and renders as a single rail.
    let firstRail = this.#isRailSubtree(data?.first);
    let secondRail = this.#isRailSubtree(data?.second);
    let enabled = this.$.isSplit && this.$.panelChrome && this.$['^panelChrome'] !== false
      && !firstRail && !secondRail;
    this.set$({
      resizeTabIndex: enabled ? '0' : '-1',
      resizeOrientation: dir === 'horizontal' ? 'vertical' : 'horizontal',
      resizePosition: Math.round(ratio * 100),
    });

    const RAIL_SIZE = dir === 'horizontal'
      ? 'var(--sn-layout-collapsed-horizontal-size, 32px)'
      : 'var(--sn-layout-collapsed-vertical-size, 28px)';


    // When both children resolve to rails this split is itself a rail. Two or more
    // collapsed leaves sharing it become side-by-side ears in a single rail band.
    let bothRail = firstRail && secondRail;
    this.#syncHostAttribute('collapse-ears', bothRail ? dir : '');

    if (bothRail) {
      this.$.firstStyle = 'flex: 1 1 0; min-width: 0; min-height: 0;';
      this.$.secondStyle = 'flex: 1 1 0; min-width: 0; min-height: 0;';
    } else if (firstRail) {

      if (dir === 'horizontal') {
        this.$.firstStyle = `width: ${RAIL_SIZE}; height: 100%; flex: 0 0 ${RAIL_SIZE};`;
        this.$.secondStyle = 'flex: 1; height: 100%;';
      } else {
        this.$.firstStyle = `height: ${RAIL_SIZE}; width: 100%; flex: 0 0 ${RAIL_SIZE};`;
        this.$.secondStyle = 'flex: 1; width: 100%;';
      }
    } else if (secondRail) {

      if (dir === 'horizontal') {
        this.$.firstStyle = 'flex: 1; height: 100%;';
        this.$.secondStyle = `width: ${RAIL_SIZE}; height: 100%; flex: 0 0 ${RAIL_SIZE};`;
      } else {
        this.$.firstStyle = 'flex: 1; width: 100%;';
        this.$.secondStyle = `height: ${RAIL_SIZE}; width: 100%; flex: 0 0 ${RAIL_SIZE};`;
      }
    } else {

      if (dir === 'horizontal') {
        this.$.firstStyle = `width: ${ratio * 100}%; height: 100%;`;
        this.$.secondStyle = `width: ${(1 - ratio) * 100}%; height: 100%;`;
      } else {
        this.$.firstStyle = `height: ${ratio * 100}%; width: 100%;`;
        this.$.secondStyle = `height: ${(1 - ratio) * 100}%; width: 100%;`;
      }
    }
  }

  /**
   * A sub-tree renders as a single collapsed rail when it is a collapsed panel,
   * or a split whose every descendant leaf panel is collapsed.
   * @param {Object} node
   * @returns {boolean}
   */
  #isRailSubtree(node) {
    if (!node) return false;
    if (node.type === 'panel') return Boolean(node.collapsed);
    if (node.type === 'split') {
      return this.#isRailSubtree(node.first) && this.#isRailSubtree(node.second);
    }
    return false;
  }

  /** @returns {Object|null} the live layout tree this node belongs to. */
  #getLayoutTree() {
    let host = this.closest?.('panel-layout') || (
      this.getRootNode?.() instanceof ShadowRoot ? this.getRootNode().host : null
    );
    return host?.$?.layoutTree || null;
  }

  /**
   * Walk the split-ancestor chain from this node up to the root to find which of
   * its four sides lie on the layout's outer boundary. A split places a sibling
   * on one side of each child, turning that side interior for the whole sub-tree.
   * @param {Object} tree
   * @returns {{top: boolean, right: boolean, bottom: boolean, left: boolean}}
   */
  #computeOuterEdges(tree) {
    let edges = { top: true, right: true, bottom: true, left: true };
    if (!tree || !this.$.nodeId) return edges;
    let childId = this.$.nodeId;
    let parentInfo = LayoutTree.findParent(tree, childId);
    while (parentInfo) {
      let { parent, which } = parentInfo;
      // A split whose both children are rails renders them as a side-by-side ear
      // row, so it lays children out horizontally regardless of its logical axis.
      let earsMode = this.#isRailSubtree(parent.first) && this.#isRailSubtree(parent.second);
      let visualDir = earsMode ? 'horizontal' : parent.direction;
      if (visualDir === 'vertical') {
        if (which === 'first') edges.bottom = false;
        else edges.top = false;
      } else {
        if (which === 'first') edges.right = false;
        else edges.left = false;
      }
      childId = parent.id;
      parentInfo = LayoutTree.findParent(tree, childId);
    }
    return edges;
  }

  /**
   * Count panels that render expanded (a rail-subtree counts as zero expanded).
   * @param {Object} node
   * @returns {number}
   */
  #countExpandedPanels(node) {
    if (!node) return 0;
    if (node.type === 'panel') return node.collapsed ? 0 : 1;
    if (node.type === 'split') {
      return this.#countExpandedPanels(node.first) + this.#countExpandedPanels(node.second);
    }
    return 0;
  }

  _updatePanelInfo() {
    let panelTypes = this.$['^panelTypes'] || {};
    if (this.$.isSplit) {
      let panels = LayoutTree.getAllPanels(this.$.nodeData.first);
      let names = panels.map(panel => panelTypes[panel.panelType]?.title || panel.panelType);
      this.$.resizeLabel = translate('layout.resizePanel', { panel: names.join(', ') });
    }
    let config = panelTypes[this.$.panelType] || {};
    this.$.panelTitle = config.title || this.$.panelType;
    this.$.panelIcon = config.icon || 'dashboard';
    let panelState = this.$.nodeData?.panelState || {};
    let closeable = Boolean(panelState.uiInvoked || panelState.removable === true);
    this.$.hasHeaderClose = config.headerClose === true && closeable;
    ensureMaterialSymbols([this.$.panelIcon]);
    this._syncBehaviorInfo(this.$.nodeData, config.behavior);


    this._injectPanelComponent(config);


    let container = this.parentElement;
    if (!container) return;
    let isSplitChild =
      container &&
      (container.classList.contains('split-first') || container.classList.contains('split-second'));


    let siblingExists = false;
    let siblingCollapsed = false;
    let isFirst = false;

    if (isSplitChild) {
      isFirst = container.classList.contains('split-first');

      let siblingContainer = isFirst
        ? container.parentElement.querySelector(':scope > .split-second')
        : container.parentElement.querySelector(':scope > .split-first');
      siblingExists = !!siblingContainer;


      if (siblingContainer) {
        let siblingNode = siblingContainer.querySelector(':scope > layout-node');

        if (siblingNode?.getAttribute('node-type') === 'panel') {
          siblingCollapsed = siblingNode.$.isCollapsed || false;
        }
      }
    }


    if (this.$.nodeType === 'panel') {
      this.$.canCollapse = false;
      this.$.collapseSlot = 'first';
      this.#syncHostAttribute('collapse-side', '');
      this.#syncHostAttribute('collapse-flat-edge', '');

      let tree = this.#getLayoutTree();
      let outerEdges = this.#computeOuterEdges(tree);
      let peerCollapseAllowed = !isSplitChild && Boolean(this.$.hasLayoutPeers);

      // The sibling being collapsed no longer forbids this one: two or more
      // adjacent siblings may collapse together and share a single ear rail. The
      // last expanded panel still cannot collapse — collapsing must leave at least
      // one other expanded panel so the layout never collapses fully into empty
      // space. A collapsed panel can always toggle back open.
      void siblingCollapsed;
      let expandedCount = tree ? this.#countExpandedPanels(tree) : 0;
      let toggleAllowed = this.$.isCollapsed || !tree || expandedCount >= 2 || peerCollapseAllowed;
      this.$.canCollapse =
        this.$.layoutCollapsePolicy !== 'never' &&
        ((!!isSplitChild && siblingExists) || peerCollapseAllowed) &&
        toggleAllowed;

      if (isSplitChild) {
        let parentNode = container.closest('layout-node');
        if (!parentNode && container.getRootNode() instanceof ShadowRoot) {
          parentNode = container.getRootNode().host;
        }

        if (parentNode) {
          let parentDir = parentNode.getAttribute('direction') || this.$.collapseDirection;
          this.$.collapseDirection = parentDir;
        }

        // Derive the collapse slot from the VISUAL outer edges, not the raw
        // split-first/second position: a collapsed ear row renders perpendicular to
        // its logical axis, so the chevron must follow the side it actually opens.
        let atSecondEdge = this.$.collapseDirection === 'horizontal'
          ? (outerEdges.right && !outerEdges.left)
          : (outerEdges.bottom && !outerEdges.top);
        this.$.collapseSlot = atSecondEdge ? 'second' : 'first';
        this.#syncHostAttribute('collapse-side', this.$.collapseSlot);

        // Flatten the rail's joints only on an edge that is a real layout boundary
        // (a rail sitting between panels keeps every joint at the frame radius).
        let flatEdge = '';
        if (this.$.isCollapsed) {
          flatEdge = this.$.collapseDirection === 'horizontal'
            ? (outerEdges.right ? 'right' : outerEdges.left ? 'left' : '')
            : (outerEdges.bottom ? 'bottom' : outerEdges.top ? 'top' : '');
        }
        this.#syncHostAttribute('collapse-flat-edge', flatEdge);

        if (parentNode) this._syncCollapsePresentation();
      } else if (peerCollapseAllowed) {
        this.$.collapseDirection = this.$.peerCollapseDirection || 'horizontal';
        this.$.collapseSlot = this.$.peerCollapseSlot || 'first';
        this.#syncHostAttribute('collapse-side', this.$.collapseSlot);
        let flatEdge = '';
        if (this.$.isCollapsed) {
          flatEdge = this.$.collapseDirection === 'horizontal'
            ? (this.$.collapseSlot === 'second' ? 'right' : 'left')
            : (this.$.collapseSlot === 'second' ? 'bottom' : 'top');
        }
        this.#syncHostAttribute('collapse-flat-edge', flatEdge);
        this._syncCollapsePresentation();
      }
    }
    let kept = this._panelMenuActions?.panelType === this.$.panelType ? this._panelMenuActions.actions : null;
    this._setPanelMenuActions(kept ?? config.menuActions ?? []);
  }

  /**
   * Inject custom component into panel content.
   * Hides existing components instead of destroying them to preserve state.
   * Uses style.display instead of hidden attribute because components may have
   * CSS rules (e.g. display:block) that override the hidden attribute.
   * @param {Object} config - Panel type configuration
   */
  _injectPanelComponent(config) {
    let contentEl = this.ref.panelContent;
    if (!contentEl) return;

    let componentTag = config.component;
    if (!componentTag) return;


    for (let child of contentEl.children) {
      child.style.display = 'none';
    }

    let existing = contentEl.querySelector(':scope > ' + componentTag);
    if (existing) {
      this._applyPanelComponentConfig(existing, config);
      existing.style.display = '';
      return;
    }


    let component = document.createElement(componentTag);
    component.dataset.panelId = this.$.nodeData?.id || '';
    this._applyPanelComponentConfig(component, config);
    contentEl.appendChild(component);
  }

  _applyPanelComponentConfig(component, config) {
    for (let [name, value] of Object.entries(config.attributes || {})) {
      if (value === false || value === null || value === undefined) {
        component.removeAttribute(name);
      } else if (value === true) {
        component.setAttribute(name, '');
      } else {
        component.setAttribute(name, String(value));
      }
    }

    for (let [name, value] of Object.entries(config.properties || {})) {
      component[name] = value;
    }
  }

  _syncBehaviorInfo(nodeData, fallback = {}) {
    let behavior = LayoutTree.getNodeBehavior(
      nodeData,
      LayoutTree.normalizeLayoutBehavior(fallback)
    );
    this.$.layoutImportance = behavior.importance;
    this.$.layoutMinInlineSize = behavior.minInlineSize;
    this.$.layoutMinBlockSize = behavior.minBlockSize;
    this.$.layoutCollapsePolicy = behavior.collapse;
    this.$.layoutOverflowPolicy = behavior.overflow;
    this.$.layoutMobileDock = behavior.mobileDock;
    this.#syncHostAttribute('importance', behavior.importance);
    this.#syncHostAttribute('collapse-policy', behavior.collapse);
    this.#syncHostAttribute('overflow-policy', behavior.overflow);
    this.#syncHostAttribute('mobile-dock-policy', behavior.mobileDock);
    this.style.setProperty('--sn-layout-panel-importance', String(behavior.importance));
    this.style.setProperty('--sn-layout-panel-min-inline-size', `${behavior.minInlineSize}px`);
    this.style.setProperty('--sn-layout-panel-min-block-size', `${behavior.minBlockSize}px`);
  }

  /**
   * Replaces the fold-down panel menu actions for this panel. They stay while the panel type stays: a refresh of the
   * panel info (layout data, collapse state) keeps them instead of falling back to the type's configured actions.
   * @param {Array<{id: string, label?: string, icon?: string, title?: string, active?: boolean, disabled?: boolean, group?: string, groupLabel?: string, groupOrder?: number, rowSpan?: number}>} actions
   */
  setPanelMenuActions(actions = []) {
    this._panelMenuActions = {
      panelType: this.$.panelType,
      actions,
    };
    this._setPanelMenuActions(actions);
  }

  _setPanelMenuActions(actions = []) {
    let customActions = Array.isArray(actions)
      ? actions
        .filter((action) => action && action.hidden !== true && action.id)
        .map(normalizePanelMenuAction)
      : [];
    let normalized = [
      ...getLayoutPanelMenuActions(this.$.nodeData, { canCollapse: this.$.canCollapse }),
      ...customActions,
    ].map(normalizePanelMenuAction);

    ensureMaterialSymbols(normalized.map((action) => action.icon));
    this.$.panelMenuActions = normalized;
    this.$.panelMenuRows = groupPanelMenuActions(normalized);
    this.$.panelMenuGrouped = this.$.panelMenuRows.length > 1;
    this.$.hasPanelMenuActions = normalized.length > 0;
    this._schedulePanelMenuActionStateSync();
    if (!normalized.length) {
      this.$.isPanelMenuOpen = false;
      this.$.panelMenuIcon = 'keyboard_arrow_down';
    }
  }

  _schedulePanelMenuActionStateSync() {
    this._syncPanelMenuActionState();
    if (typeof requestAnimationFrame !== 'undefined') {
      this._cancelPanelMenuActionStateSync();
      this._panelMenuActionStateFrame = requestAnimationFrame(() => {
        this._panelMenuActionStateFrame = 0;
        this._syncPanelMenuActionState();
      });
    }
  }

  _cancelPanelMenuActionStateSync() {
    if (this._panelMenuActionStateFrame && typeof cancelAnimationFrame !== 'undefined') {
      cancelAnimationFrame(this._panelMenuActionStateFrame);
    }
    this._panelMenuActionStateFrame = 0;
  }

  _syncPanelMenuActionState() {
    // A queued frame can outlive the node: Symbiote's deferred teardown nulls the
    // reactive context, so `this.$` reads become nullish. Bail before touching it.
    let panelMenuActions = this.$?.panelMenuActions;
    if (!this.isConnected || !panelMenuActions) return;
    let actions = new Map(panelMenuActions.map((action) => [action.id, action]));
    for (let button of this.querySelectorAll('.panel-menu-action[data-menu-action-id]')) {
      let action = actions.get(button.dataset.menuActionId);
      let active = Boolean(action?.active);
      let disabled = Boolean(action?.disabled);
      button.toggleAttribute('active', active);
      button.toggleAttribute('disabled', disabled);
      button.disabled = disabled;
    }
  }

  _onPanelMenuClick = (event) => {
    let button = event.target.closest('.panel-menu-action[data-menu-action-id]');
    if (!button || button.closest('layout-node') !== this) return;
    event.preventDefault();
    event.stopPropagation();
    this._runPanelMenuAction(event);
  };

  // Escape inside this panel's own menu closes it and returns focus to its toggle.
  _onPanelMenuKeydown = (event) => {
    if (event.key !== 'Escape' || !this.$.isPanelMenuOpen) return;
    let menuPart = event.target?.closest?.('.panel-menu-drawer, .panel-menu-toggle');
    if (!menuPart || menuPart.closest('layout-node') !== this) return;
    event.preventDefault();
    event.stopPropagation();
    this.$.isPanelMenuOpen = false;
    this.$.panelMenuIcon = 'keyboard_arrow_down';
    this.querySelector(':scope > .panel-view > .panel-header > .panel-menu-toggle')?.focus();
  };

  _onSplitResizerPointerDown = (event) => {
    let resizer = event.target?.closest?.('.split-resizer');
    if (!resizer || resizer.closest('layout-node') !== this) return;
    this._startResize(event);
  };

  _clearRuntimeSplitRatio() {
    if (!this.$.nodeData) return;
    delete this.$.nodeData[LayoutTree.RUNTIME_SPLIT_RATIO];
  }

  _togglePanelMenu() {
    if (this.$.panelChrome === false || this.$['^panelChrome'] === false) return;
    if ((this.$.isCollapsed && !this.hasAttribute('mobile-panel-rail-item'))
      || !this.$.hasPanelMenuActions) return;
    this.$.isPanelMenuOpen = !this.$.isPanelMenuOpen;
    this.$.panelMenuIcon = this.$.isPanelMenuOpen ? 'keyboard_arrow_up' : 'keyboard_arrow_down';
    this._schedulePanelMenuActionStateSync();
  }

  _runPanelMenuAction(event) {
    let id = event.target.closest('[data-menu-action-id]')?.dataset.menuActionId;
    if (!id) return;
    let action = this.$.panelMenuActions.find((item) => item.id === id);
    if (!action || action.disabled) return;
    if (action.id === 'layout:collapse-toggle') {
      this._toggleCollapse();
      this.$.isPanelMenuOpen = false;
      this.$.panelMenuIcon = 'keyboard_arrow_down';
      return;
    }
    let detail = {
      panelId: this.$.nodeId,
      panelType: this.$.panelType,
      actionId: action.id,
      action,
    };

    let component = this._getActivePanelComponent();
    component?.dispatchEvent(new CustomEvent('panel-menu-action', {
      bubbles: false,
      composed: false,
      detail,
    }));

    this.dispatchEvent(new CustomEvent('panel-menu-action', {
      bubbles: true,
      composed: true,
      detail,
    }));
  }

  _getActivePanelComponent() {
    return Array.from(this.ref.panelContent?.children || [])
      .find((child) => child.style.display !== 'none') || null;
  }

  _renderNode(data) {
    this.$.panelChrome = this.$.panelChrome !== false && this.$['^panelChrome'] !== false;
    this.setAttribute('panel-chrome', this.$.panelChrome ? 'default' : 'none');

    let prevType = this.getAttribute('node-type');
    this.#syncHostAttribute('node-type', data.type);

    if (data.type === 'split') {
      if (prevType === 'panel') {
        if (this.ref.panelContent) this.ref.panelContent.replaceChildren();
        this.$.isPanelMenuOpen = false;
        this.$.panelMenuIcon = 'keyboard_arrow_down';
      }
      this.#syncHostAttribute('direction', data.direction);
      this._renderSplit(data);
    } else {
      this.removeAttribute('direction');
      this.$.isPanelMenuOpen = false;
      this.$.panelMenuIcon = 'keyboard_arrow_down';


      if (prevType === 'split') {
        if (this.ref.first) this.ref.first.replaceChildren();
        if (this.ref.second) this.ref.second.replaceChildren();
      }

      this._updatePanelInfo();
    }
  }

  _renderSplit(data) {


    if (data.first && this.ref.first) {
      this._ensureChildNode(this.ref.first, data.first);
    }
    if (data.second && this.ref.second) {
      this._ensureChildNode(this.ref.second, data.second);
    }
  }

  /**
   * @param {HTMLElement} container
   * @param {Object} nodeData
   */
  _ensureChildNode(container, nodeData) {
    let children = Array.from(container.children)
      .filter((item) => item.localName === 'layout-node');
    let child = children.find((item) => this.#matchesLayoutNode(item, nodeData));
    if (!child) {
      child = this.#findReusableLayoutNode(container, nodeData);
    }
    let movingReusableChild = child && child.parentElement !== container;
    if (movingReusableChild) {
      suspendLayoutSubtree(child, { reason: 'layout-move' });
      try {
        container.appendChild(child);
      } finally {
        resumeLayoutSubtree(child, { reason: 'layout-move' });
      }
    }
    for (let node of children.slice(1)) {
      if (node !== child) node.remove();
    }
    if (children[0] && children[0] !== child) {
      children[0].remove();
    }
    if (!child) {
      child = document.createElement('layout-node');
      container.appendChild(child);

      if (typeof setTimeout !== 'undefined') {
        setTimeout(() => child._updatePanelInfo && child._updatePanelInfo());
      }
    }

    child.$.panelChrome = this.$.panelChrome !== false;
    child.setAttribute('panel-chrome', this.$.panelChrome ? 'default' : 'none');
    // Reference the live tree node (not a shallow copy) so a nested split's resize
    // — which mutates nodeData.ratio — reaches the master layout tree and survives
    // the next _renderRoot/_saveLayout. The root node already holds this reference;
    // copying here detached every nested split from the tree, so its ratio reset.
    child.$.nodeData = nodeData;
  }

  #matchesLayoutNode(node, nodeData) {
    return node?.localName === 'layout-node' && node.$?.nodeId === nodeData?.id;
  }

  #findReusableLayoutNode(container, nodeData) {
    if (!nodeData?.id) return null;
    let scope = this.closest?.('panel-layout') || this.getRootNode?.() || this.parentElement;
    let candidates = Array.from(scope?.querySelectorAll?.('layout-node') || []);
    return candidates.find((candidate) => (
      this.#matchesLayoutNode(candidate, nodeData) &&
      candidate !== this &&
      !candidate.contains(container)
    )) || null;
  }

  _onPanelMenuActions = (event) => {
    if (event.target === this) return;
    let panelId = event.detail?.panelId || event.target?.dataset?.panelId;
    if (panelId && panelId !== this.$.nodeId) return;
    this.setPanelMenuActions(event.detail?.actions || []);
    event.stopPropagation();
  };

  #resizeByKey(event) {
    if (this.$.resizeTabIndex !== '0') return;
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    let horizontal = this.$.direction === 'horizontal';
    let position = (this.$.nodeData[LayoutTree.RUNTIME_SPLIT_RATIO] ?? this.$.ratio) * 100;
    if (event.key === (horizontal ? 'ArrowLeft' : 'ArrowUp')) position -= 5;
    else if (event.key === (horizontal ? 'ArrowRight' : 'ArrowDown')) position += 5;
    else if (event.key === 'Home') position = 10;
    else if (event.key === 'End') position = 90;
    else return;
    event.preventDefault();
    event.stopPropagation();
    this.#resizeSplit(position / 100);
  }

  #resizeSplit(ratio) {
    if (!this.$.isSplit || !Number.isFinite(ratio)) return;
    let split = this.$.nodeData;
    let previous = split.ratio;
    this._clearRuntimeSplitRatio();
    LayoutTree.resizeSplit(split, split.id, ratio);
    this.$.ratio = split.ratio;
    this._updateStyles();
    if (split.ratio !== previous) this._notifyChange();
  }

  _startResize(e) {
    if (this.$.panelChrome === false || this.$['^panelChrome'] === false) return;
    e.preventDefault();
    e.stopPropagation();
    this._clearRuntimeSplitRatio();
    this.toggleAttribute('resizing', true);


    const COLLAPSE_THRESHOLD = 0.05;
    const UNCOLLAPSE_THRESHOLD = 0.08;

    let onMove = (moveEvent) => {
      let rect = this.getBoundingClientRect();
      let currentPos = this.$.direction === 'horizontal' ? moveEvent.clientX : moveEvent.clientY;
      let containerSize = this.$.direction === 'horizontal' ? rect.width : rect.height;
      let startOffset = this.$.direction === 'horizontal' ? rect.left : rect.top;


      let rawRatio = (currentPos - startOffset) / containerSize;


      let firstChild = this.ref.first?.querySelector(':scope > layout-node');
      let secondChild = this.ref.second?.querySelector(':scope > layout-node');


      if (rawRatio < COLLAPSE_THRESHOLD && firstChild && !firstChild.$.isCollapsed) {

        firstChild._setCollapsed(true);
        return;
      } else if (rawRatio > UNCOLLAPSE_THRESHOLD && firstChild?.$.isCollapsed) {

        firstChild._setCollapsed(false);
      }


      if (rawRatio > 1 - COLLAPSE_THRESHOLD && secondChild && !secondChild.$.isCollapsed) {

        secondChild._setCollapsed(true);
        return;
      } else if (rawRatio < 1 - UNCOLLAPSE_THRESHOLD && secondChild?.$.isCollapsed) {

        secondChild._setCollapsed(false);
      }


      if (firstChild?.$.isCollapsed || secondChild?.$.isCollapsed) {
        return;
      }


      this.#resizeSplit(rawRatio);
    };

    let onUp = () => {
      this.removeAttribute('resizing');
      document.removeEventListener('pointermove', onMove);
      document.removeEventListener('pointerup', onUp);
    };

    document.addEventListener('pointermove', onMove);
    document.addEventListener('pointerup', onUp);
  }

  #syncHostAttribute(name, value) {
    if (value === undefined || value === null || value === '') {
      this.removeAttribute(name);
      return;
    }
    this.toggleAttribute(name, true);
    let attr = this.getAttributeNode(name);
    if (attr) attr.value = String(value);
  }

  _notifyChange() {
    this.dispatchEvent(
      new CustomEvent('layout-change', {
        bubbles: true,
        detail: { nodeId: this.$.nodeId },
      })
    );
  }

  _syncCollapsePresentation() {
    this.#syncHostAttribute('collapse-dir', this.$.isCollapsed ? this.$.collapseDirection : '');
    this.$.collapseIcon = this._getCollapseIcon();
  }

  _getCollapseIcon() {
    // The chevron points the way the button acts: when expanded it shows the
    // collapse direction (toward the panel's own edge of the split), when collapsed
    // it shows the expand direction. Derived from slot + split direction + state.
    let isFirst = this.$.collapseSlot !== 'second';
    if (this.$.collapseDirection === 'horizontal') {
      if (this.$.isCollapsed) return isFirst ? 'chevron_right' : 'chevron_left';
      return isFirst ? 'chevron_left' : 'chevron_right';
    }
    if (this.$.isCollapsed) return isFirst ? 'expand_more' : 'expand_less';
    return isFirst ? 'expand_less' : 'expand_more';
  }

  #navigateRail(direction) {
    let layout = this.closest('panel-layout');
    let rail = layout?.closest('panel-layout[mobile-panel-rail-enabled]');
    rail?.scrollToAdjacentPanel(this.$.nodeId, direction, { layout });
  }

  _toggleCollapse() {
    if (this.$.panelChrome === false || this.$['^panelChrome'] === false) return;
    if (this.$.layoutCollapsePolicy === 'never') return;


    this.dispatchEvent(
      new CustomEvent('panel-collapse-toggle', {
        bubbles: true,
        composed: true,
        detail: {
          panelId: this.$.nodeId,
          collapsed: !this.$.isCollapsed,
        },
      })
    );
  }

  /**
   * Programmatically set collapsed state (used by resize gesture)
   * @param {boolean} collapsed
   */
  _setCollapsed(collapsed) {
    if (this.$.panelChrome === false || this.$['^panelChrome'] === false) return;
    if (this.$.layoutCollapsePolicy === 'never') return;
    if (this.$.isCollapsed === collapsed) return;


    this.dispatchEvent(
      new CustomEvent('panel-collapse-toggle', {
        bubbles: true,
        composed: true,
        detail: {
          panelId: this.$.nodeId,
          collapsed: collapsed,
        },
      })
    );
  }

  _toggleFullscreen() {
    if (this.$.panelChrome === false || this.$['^panelChrome'] === false) return;

    if (this.$.isCollapsed && !this.hasAttribute('mobile-panel-rail-item')) return;

    this.dispatchEvent(
      new CustomEvent('panel-fullscreen', {
        bubbles: true,
        composed: true,
        detail: { panelId: this.$.nodeId },
      })
    );
  }

  _closePanel() {
    if (this.$.panelChrome === false || this.$['^panelChrome'] === false) return;
    if (!this.$.hasHeaderClose) return;

    this.dispatchEvent(
      new CustomEvent('panel-close', {
        bubbles: true,
        composed: true,
        detail: { panelId: this.$.nodeId },
      })
    );
  }

  _showTypeMenu(e) {
    if (this.$.panelChrome === false || this.$['^panelChrome'] === false) return;

    if (this.$.isCollapsed) return;

    let rect = e.target.getBoundingClientRect();
    this.dispatchEvent(
      new CustomEvent('panel-type-menu', {
        bubbles: true,
        composed: true,
        detail: {
          panelId: this.$.nodeId,
          currentType: this.$.panelType,
          x: rect.left,
          y: rect.bottom + 4,
        },
      })
    );
  }
}

LayoutNode.template = template;
LayoutNode.rootStyles = styles;

LayoutNode.reg('layout-node');
