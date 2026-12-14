/**
 * @fileoverview Layout - Root container for panel layouts.
 * Uses LayoutNode for recursive BSP tree rendering.
 * Handles explicit panel menu events for split/remove operations.
 */

import Symbiote from '@symbiotejs/symbiote';
import { ensureMaterialSymbols } from '../../icons/MaterialSymbols.js';
import * as LayoutTree from './../LayoutTree.js';
import { resumeLayoutSubtree, suspendLayoutSubtree } from './../lifecycle.js';
import { translate } from '../../locale/index.js';
import { template } from './Layout.tpl.js';
import { styles } from './Layout.css.js';
import './../LayoutNode/LayoutNode.js';
import './../PanelMenu/PanelMenu.js';
import { getFocusableElements } from '../../ui/focus-trap.js';
import FullscreenComposition from './FullscreenComposition.js';

function setAttributeIfChanged(element, name, value) {
  let next = String(value);
  if (element.getAttribute(name) !== next) {
    element.setAttribute(name, next);
  }
}

function toggleAttributeIfChanged(element, name, value) {
  let next = Boolean(value);
  if (element.hasAttribute(name) !== next) {
    element.toggleAttribute(name, next);
  }
}

function setStylePropertyIfChanged(style, name, value) {
  if (style.getPropertyValue(name) !== value) {
    style.setProperty(name, value);
  }
}

function setImportantStylePropertyIfChanged(style, name, value) {
  if (style.getPropertyValue(name) !== value || style.getPropertyPriority(name) !== 'important') {
    style.setProperty(name, value, 'important');
  }
}

function syncOptionalAttribute(element, name, value) {
  if (value === undefined || value === null || value === '') {
    if (element.hasAttribute(name)) element.removeAttribute(name);
    return;
  }
  setAttributeIfChanged(element, name, value);
}

function drawerTranslateTransform(value) {
  return `translate3d(${value}, 0, 0)`;
}

const LAYOUT_PEER_GROUPS = new Map();
const LAYOUT_PEER_PENDING_GROUPS = new Set();
let layoutPeerRefreshFrame = 0;
const NATIVE_RAIL_LAYOUTS = new Set();

// --- Drawer Escape ownership ----------------------------------------------
// Historically every Layout attached its own keydown listener to
// ownerDocument and guarded the event with a per-event settle marker. Under
// bubble phase document listeners fire in *registration* order, so the marker
// merely made the first-registered layout the winner — regardless of which
// layout actually owned the interaction (nested layout, focused drawer, top
// overlay). Instead, one shared listener per document elects the Escape owner
// from live DOM evidence: event composed path → focus chain (shadow-aware,
// nesting-aware) → most recent drawer activity. Already-handed Escape (nested
// menu/dialog that called preventDefault or stopped propagation earlier on
// the path) is still honored by bailing out up front.
const DRAWER_ESCAPE_CONTEXTS = new WeakMap();
let drawerActivitySeq = 0;

// Flick detection. The trailing window decides the velocity, so a slow drag
// that ends with a nudge is not mistaken for a flick. 0.35 px/ms is 350 px/s,
// brisk but reachable for a deliberate short swipe. No separate minimum
// travel is needed: a primary gesture only activates past 16px, and a rail
// gesture under 5px is a tap, which toggles by contract.
const DRAWER_FLICK_VELOCITY_WINDOW_MS = 100;
const DRAWER_FLICK_MIN_VELOCITY = 0.35;

// Layout rounding tolerance when checking that a drag still runs on the
// surface it started on.
const DRAWER_GEOMETRY_TOLERANCE_PX = 2;

function getDrawerEscapeContext(documentRef) {
  let context = DRAWER_ESCAPE_CONTEXTS.get(documentRef);
  if (!context) {
    context = { layouts: new Set(), handler: null };
    context.handler = (e) => dispatchDrawerEscape(context, e);
    DRAWER_ESCAPE_CONTEXTS.set(documentRef, context);
    documentRef.addEventListener('keydown', context.handler);
  }
  return context;
}

function registerDrawerEscapeListener(layout) {
  let documentRef = layout.ownerDocument;
  if (!documentRef) return;
  getDrawerEscapeContext(documentRef).layouts.add(layout);
}

function unregisterDrawerEscapeListener(layout) {
  let documentRef = layout.ownerDocument;
  let context = documentRef && DRAWER_ESCAPE_CONTEXTS.get(documentRef);
  if (!context) return;
  context.layouts.delete(layout);
  if (!context.layouts.size) {
    documentRef.removeEventListener('keydown', context.handler);
    DRAWER_ESCAPE_CONTEXTS.delete(documentRef);
  }
}

// Deepest open-shadow descendant of `node` (or null). Closed shadow roots are
// opaque from the outside by design: the walk stops at their host — a real
// platform boundary, not an error.
function getDeepActiveElement(node) {
  let current = node || null;
  // A visited set makes the walk total: environments whose shadow focus is
  // synthesized can report a cycle that would otherwise spin forever.
  const visited = new Set();
  while (current && !visited.has(current)) {
    visited.add(current);
    let inner = current.shadowRoot?.activeElement || null;
    if (!inner || inner === current) break;
    current = inner;
  }
  return current;
}

// Shadow-aware containment: `root` owns `node` when node is in its subtree or
// in the subtree of any open shadow root it hosts. `contains` alone stops at
// shadow edges, which made focus appear to live outside its own surface.
function deepContains(root, node) {
  if (!root || !node) return false;
  for (let current = node; current; current = current.getRootNode?.()?.host) {
    if (current === root || root.contains?.(current)) return true;
  }
  return false;
}

// Focus chain for Escape ownership, ordered OUTERMOST FIRST: document
// .activeElement, then the shadow hosts it lives behind, and finally the
// deepest focused element. Outer-first matches how ownership is read (the page
// before the island inside it), so callers can stop at the first ancestor they
// recognise; the innermost owner is selected by walking the chain backwards.
function getDeepFocusChain(documentRef) {
  let deepest = getDeepActiveElement(documentRef?.activeElement || null);
  if (!deepest) return [];
  let chain = [];
  for (let node = deepest; node; node = node.parentElement || node.getRootNode?.()?.host) {
    chain.push(node);
    if (node === documentRef) break;
  }
  return chain.reverse();
}

function dispatchDrawerEscape(context, e) {
  if (e.key !== 'Escape' || e.defaultPrevented || e.__snLayoutDrawerSettled) return;
  let candidates = [];
  for (let layout of context.layouts) {
    if (!layout.isConnected || !layout.hasAttribute?.('drawer-mode-active')) continue;
    if (layout._isDrawerOpen('start') || layout._isDrawerOpen('end')) candidates.push(layout);
  }
  if (!candidates.length) return;
  let owner = electDrawerEscapeOwner(candidates, e);
  owner?._consumeDrawerEscape(e);
}

function electDrawerEscapeOwner(candidates, e) {
  if (candidates.length === 1) return candidates[0];
  // (1) Event path: the deepest layout on the composed path owns the key,
  //     independent of listener registration order.
  let path = typeof e.composedPath === 'function' ? e.composedPath() : null;
  if (path?.length) {
    let hit = path.find((node) => candidates.includes(node));
    if (hit) return hit;
  }
  // (2) Focus: the DEEPEST layout whose subtree (shadow included) holds
  //     focus. A match `c` is deepest when no other match is its descendant.
  let focusChain = getDeepFocusChain(candidates[0].ownerDocument);
  // The chain runs outermost first, so the innermost owning layout is the LAST
  // match in document order; shadow containment decides which of the matches
  // for one node is the most specific.
  for (let index = focusChain.length - 1; index >= 0; index -= 1) {
    let node = focusChain[index];
    let matches = candidates.filter((layout) => deepContains(layout, node));
    if (matches.length) {
      return matches.find((layout) => !matches.some((other) => other !== layout && deepContains(layout, other)))
        || matches[0];
    }
  }
  // (3) Topmost interactive layer: the drawer most recently (re)opened.
  return candidates.reduce((top, layout) =>
    (layout._drawerActivityStamp >= top._drawerActivityStamp ? layout : top));
}

function normalizeLayoutPeerGroup(value) {
  return String(value || '').trim();
}

function hasHiddenAncestor(element) {
  for (let node = element; node; node = node.parentElement) {
    if (node.hidden || node.style?.display === 'none') return true;
  }
  return false;
}

function getLayoutPeerRect(layout) {
  return layout.getBoundingClientRect?.() || { left: 0, top: 0, width: 0, height: 0 };
}

function getOwnedLayoutNodes(layout, selector = 'layout-node') {
  return Array.from(layout.querySelectorAll(selector))
    .filter((node) => node.closest('panel-layout') === layout);
}

function isVisibleLayoutPeer(layout) {
  if (!layout?.isConnected || hasHiddenAncestor(layout)) return false;
  let rect = getLayoutPeerRect(layout);
  return (rect.width || rect.height) ? true : layout.hasAttribute('root-collapsed');
}

function compareLayoutDocumentOrder(a, b) {
  let position = a.compareDocumentPosition?.(b) || 0;
  if (position & 4) return -1;
  if (position & 2) return 1;
  return 0;
}

function resolvePeerCollapseInfo(layout, peers) {
  let visiblePeers = peers.filter((peer) => peer !== layout && isVisibleLayoutPeer(peer));
  if (!visiblePeers.length) {
    return { hasPeers: false, direction: 'horizontal', slot: 'first' };
  }

  let ownRect = getLayoutPeerRect(layout);
  let ownCenterX = ownRect.left + (ownRect.width || 0) / 2;
  let ownCenterY = ownRect.top + (ownRect.height || 0) / 2;
  let peerCenters = visiblePeers.map((peer) => {
    let rect = getLayoutPeerRect(peer);
    return {
      x: rect.left + (rect.width || 0) / 2,
      y: rect.top + (rect.height || 0) / 2,
    };
  });
  let peerCenterX = peerCenters.reduce((sum, item) => sum + item.x, 0) / peerCenters.length;
  let peerCenterY = peerCenters.reduce((sum, item) => sum + item.y, 0) / peerCenters.length;
  let dx = peerCenterX - ownCenterX;
  let dy = peerCenterY - ownCenterY;

  if (Math.abs(dx) > 1 || Math.abs(dy) > 1) {
    if (Math.abs(dx) >= Math.abs(dy)) {
      return { hasPeers: true, direction: 'horizontal', slot: dx < 0 ? 'second' : 'first' };
    }
    return { hasPeers: true, direction: 'vertical', slot: dy < 0 ? 'second' : 'first' };
  }

  let ordered = [layout, ...visiblePeers].sort(compareLayoutDocumentOrder);
  return {
    hasPeers: true,
    direction: 'horizontal',
    slot: ordered.indexOf(layout) === 0 ? 'first' : 'second',
  };
}

function refreshLayoutPeerGroup(group) {
  let layouts = LAYOUT_PEER_GROUPS.get(group);
  if (!layouts) return;
  for (let layout of Array.from(layouts)) {
    if (!layout.isConnected) {
      layouts.delete(layout);
      continue;
    }
    layout._syncLayoutPeerState?.();
  }
  if (!layouts.size) LAYOUT_PEER_GROUPS.delete(group);
}

function scheduleLayoutPeerGroupRefresh(group) {
  group = normalizeLayoutPeerGroup(group);
  if (!group) return;
  LAYOUT_PEER_PENDING_GROUPS.add(group);
  if (layoutPeerRefreshFrame) return;
  let schedule = typeof requestAnimationFrame === 'function'
    ? requestAnimationFrame
    : (callback) => setTimeout(callback, 0);
  layoutPeerRefreshFrame = schedule(() => {
    layoutPeerRefreshFrame = 0;
    let groups = Array.from(LAYOUT_PEER_PENDING_GROUPS);
    LAYOUT_PEER_PENDING_GROUPS.clear();
    groups.forEach(refreshLayoutPeerGroup);
  });
}

export class Layout extends Symbiote {
  #initialRailTimer = null;
  #initialRailComplete = false;
  #animateInitialRail = false;
  #initialRailSignature = '';

  init$ = {

    '@storage-key': '',
    '@min-panel-size': 50,
    '@min-panel-inline-size': 220,
    '@min-panel-block-size': 160,
    '@responsive-mode': 'preserve',
    '@responsive-breakpoint': 720,
    '@swipe-control': 'edge',
    '@overflow-mode': 'collapse',
    '@auto-collapse': true,
    '@drawer-hover-open': false,
    '@layout-peer-group': '',
    '@fullscreen-scope': 'local',


    layoutTree: null,
    layoutBehavior: null,


    panelTypes: {},

    panelChrome: true,


    fullscreenPanelId: null,


    hasFullscreenTabs: false,
    tabItems: [],

    drawerStartOpen: false,
    drawerEndOpen: false,
    drawerStartPanelId: '',
    drawerEndPanelId: '',
    // Accessible name of the modal drawer backdrop; hosts may override per
    // locale, defaults follow the UI locale.
    drawerBackdropLabel: translate('layout.closeDrawer'),


    onTabClick: (e) => {
      let panelId = e.target.closest('[data-panel-id]')?.dataset.panelId;
      if (panelId && panelId !== this.$.fullscreenPanelId) {
        this._switchFullscreenPanel(panelId);
      }
    },


    onDrawerBackdropClick: () => this.closeDrawer(),
    onMobilePanelRailClick: (event) => {
      let button = event.target.closest?.('[data-mobile-panel-id]');
      if (!button) return;
      let entry = this._mobilePanelEntries?.find((item) => item.key === button.dataset.mobilePanelId);
      if (entry) this.scrollToPanel(entry.id, { layout: entry.layout });
    },
    onMobilePanelRailScroll: () => this._scheduleMobilePanelRailSelection(),
    // Only a thumb or a key on this row may decide where the reader is; the
    // library scrolls the row itself when panels arrive, and that must not be
    // mistaken for a choice the reader made.
    onMobilePanelRailIntent: () => { this._mobilePanelRailIntent = true; },
  };

  connectedCallback() {
    NATIVE_RAIL_LAYOUTS.add(this);
    super.connectedCallback?.();
    this._connectLayoutLifecycle();
    this._syncPeerGroupRegistration();
    this._scheduleConnectedLayoutRefresh();
    this._syncMobilePanelRail();
    this.addEventListener('scroll', this.$.onMobilePanelRailScroll, { passive: true });
    this.addEventListener('scrollend', this._settleMobilePanelRailSelection);
    this.addEventListener('pointerdown', this.$.onMobilePanelRailIntent, { capture: true, passive: true });
    this.addEventListener('keydown', this.$.onMobilePanelRailIntent, { capture: true });
    this.addEventListener('layout-change', this._scheduleMobilePanelRailSync);
    this.addEventListener('layout-ui-panel-open', this._scheduleMobilePanelRailSync);
    this.addEventListener('layout-ui-panel-close', this._scheduleMobilePanelRailSync);
  }

  setMobilePanelRail(enabled, {
    label = 'Panel navigation', target = null, initialPanelType = null,
    animateInitialPanel = false,
  } = {}) {
    this.#animateInitialRail = animateInitialPanel;
    this._mobilePanelRailInitialType = initialPanelType;
    this._mobilePanelRailEnabled = Boolean(enabled);
    this._mobilePanelRailTarget = target;
    this.ref.mobilePanelRail?.setAttribute('aria-label', label);
    this.toggleAttribute('mobile-panel-rail-enabled', this._mobilePanelRailEnabled);
    this._syncMobilePanelRail();
    this._syncMobilePanelRailSize();
  }

  _scheduleMobilePanelRailSync() {
    if (this._mobilePanelRailSyncFrame) return;
    let schedule = globalThis.requestAnimationFrame || ((callback) => setTimeout(callback, 0));
    this._mobilePanelRailSyncFrame = schedule(() => {
      this._mobilePanelRailSyncFrame = 0;
      this._syncMobilePanelRail();
    });
  }

  // A responsive projection lands later than the call that re-enables the rail:
  // the host restores the workspace panel on a following frame, so a collection
  // taken at enable time can keep a one-button navigation until the next resize.
  _observeMobilePanelRailPanels() {
    if (typeof MutationObserver === 'undefined') return;
    if (!this._mobilePanelRailEnabled) {
      this._mobilePanelRailPanelObserver?.disconnect();
      this._mobilePanelRailPanelObserver = null;
      return;
    }
    this._mobilePanelRailPanelObserver ||= new MutationObserver((records) => {
      if (this.#mobilePanelRailPanelMutation(records)) this._scheduleMobilePanelRailSync();
    });
    this._mobilePanelRailPanelObserver.observe(this, { childList: true, subtree: true });
  }

  // Only panel-bearing insertions matter; chat text and media churn must not
  // re-collect the rail on every DOM write.
  #mobilePanelRailPanelMutation(records) {
    for (let record of records) {
      for (let node of [...record.addedNodes, ...record.removedNodes]) {
        if (node.nodeType !== 1) continue;
        if (node.matches?.('layout-node, panel-layout')) return true;
        if (node.querySelector?.('layout-node, panel-layout')) return true;
      }
    }
    return false;
  }

  scrollToPanel(panelId, { layout = this } = {}) {
    let entry = this._mobilePanelEntries?.find((item) => item.id === panelId && item.layout === layout);
    if (!entry?.node || !this._mobilePanelRailEnabled || typeof this.scrollTo !== 'function') return false;
    // Asking for a panel by id is an intent: a tree change that follows must
    // keep the reader there instead of reopening the row on the first panel.
    this._mobilePanelRailChosen = true;
    this._scrollToRailEntry(entry);
    return true;
  }

  scrollToAdjacentPanel(panelId, direction, { layout = this } = {}) {
    let entries = this._mobilePanelEntries || [];
    let index = entries.findIndex((entry) => entry.id === panelId && entry.layout === layout);
    let neighbor = index >= 0 ? entries[index + Math.sign(direction)] : null;
    return neighbor ? this.scrollToPanel(neighbor.id, { layout: neighbor.layout }) : false;
  }

  _scrollToRailEntry(entry, { behavior = 'smooth' } = {}) {
    let railRect = this.getBoundingClientRect();
    let panelRect = entry.node.getBoundingClientRect();
    let left = this.scrollLeft + panelRect.left - railRect.left;
    let reducedMotion = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    this.scrollTo({ left, behavior: reducedMotion ? 'instant' : behavior });
    this._setMobilePanelRailActive(entry.key);
  }

  _setMobilePanelRailActive(key) {
    for (let button of this.ref.mobilePanelRail?.querySelectorAll('[data-mobile-panel-id]') || []) {
      if (button.dataset.mobilePanelId === key) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    }
    this._mobilePanelRailActiveKey = key;
  }

  _syncMobilePanelRail() {
    let rail = this.ref.mobilePanelRail;
    if (!rail) return;
    // A layout that sits inside someone else's row has no row of its own: its
    // panels are collected by that owner, and a second button group would be a
    // second, disagreeing source of "which panel is current".
    if (this.hasAttribute('mobile-panel-rail-child')) {
      rail.hidden = true;
      return;
    }
    if (this._mobilePanelRailEnabled && this._isFullscreenActive()) {
      this._endCompositionFullscreen();
      this._exitLocalFullscreen();
      this._scheduleMobilePanelRailSync();
      return;
    }
    rail.hidden = !this._mobilePanelRailEnabled;
    this._observeMobilePanelRailPanels();
    if (this._mobilePanelRailTarget?.append && rail.parentElement !== this._mobilePanelRailTarget) {
      this._mobilePanelRailTarget.append(rail);
    }
    if (!this._mobilePanelRailEnabled) {
      let selectedKey = rail.querySelector('[aria-current="page"]')?.dataset.mobilePanelId;
      if (selectedKey) this._mobilePanelRailActiveKey = selectedKey;
      for (let layout of this._mobilePanelRailLayouts || [this]) {
        layout.style.removeProperty('--sn-mobile-panel-rail-count');
        for (let node of layout.querySelectorAll('layout-node')) {
          node.removeAttribute('mobile-panel-rail-item');
          node.removeAttribute('mobile-panel-rail-both-directions');
          node.removeAttribute('mobile-panel-container');
          node.removeAttribute('mobile-panel-rail-excluded');
          node.style.removeProperty('--sn-mobile-panel-rail-index');
        }
        let listener = this._mobilePanelRailTreeListeners?.get(layout);
        if (listener) layout.removeEventListener('layout-change', listener);
      }
      this._mobilePanelRailLayouts = new Set();
      this._mobilePanelRailTreeListeners = new Map();
      this._mobilePanelEntries = [];
      rail.replaceChildren();
      return;
    }
    // A host mounts panels progressively — the dock's own panel is in the row
    // long before the page layout contributes its panels — so the panel that
    // happened to be first in the earliest collection is not the one the reader
    // chose. Until an explicit navigation or a settled scroll says otherwise,
    // the row opens on the first panel of the current tree.
    let previousKey = this._mobilePanelRailChosen
      ? (rail.querySelector('[aria-current="page"]')?.dataset.mobilePanelId || this._mobilePanelRailActiveKey)
      : null;
    let previousIndex = Math.max(0, this._mobilePanelEntries?.findIndex((item) => item.key === previousKey) ?? 0);
    let entries = this._collectMobilePanelEntries(this);
    this._mobilePanelEntries = entries;
    for (let layout of this._mobilePanelRailLayouts || []) {
      layout.style.setProperty('--sn-mobile-panel-rail-count', String(entries.length));
    }
    entries.forEach((entry, index) => {
      entry.node.style.setProperty('--sn-mobile-panel-rail-index', String(index));
      entry.node.toggleAttribute('mobile-panel-rail-both-directions',
        index > 0 && index < entries.length - 1);
    });
    let buttons = new Map(Array.from(rail.children, (button) => [button.dataset.mobilePanelId, button]));
    for (let entry of entries) {
      let button = buttons.get(entry.key) || document.createElement('button');
      buttons.delete(entry.key);
      button.type = 'button';
      button.dataset.mobilePanelId = entry.key;
      button.textContent = entry.title;
      if (!button.hasAttribute('data-mobile-panel-bound')) {
        button.setAttribute('data-mobile-panel-bound', '');
        button.addEventListener('click', this.$.onMobilePanelRailClick);
      }
      rail.append(button);
    }
    for (let obsolete of buttons.values()) obsolete.remove();
    let active = entries.some((entry) => entry.key === previousKey)
      ? previousKey
      : (!this._mobilePanelRailChosen
        && !this.#animateInitialRail
        && entries.find((entry) => entry.panelType === this._mobilePanelRailInitialType)?.key)
        || entries[Math.min(previousIndex, entries.length - 1)]?.key;
    if (active) this._setMobilePanelRailActive(active);
    this._syncMobilePanelRailSize();
    let activeEntry = entries.find((entry) => entry.key === active);
    if (activeEntry && this.#animateInitialRail && !this._mobilePanelRailChosen
      && !this._mobilePanelRailIntent) {
      this._scrollToRailEntry(activeEntry, { behavior: 'instant' });
    }
    // A thumb or a key already on the row owns where it goes: re-anchoring while
    // the reader is mid-gesture would snap them back to the slide they left.
    if (activeEntry && !this._mobilePanelRailIntent && typeof this.scrollTo === 'function') {
      let schedule = globalThis.requestAnimationFrame || ((callback) => setTimeout(callback, 0));
      schedule(() => {
        if (this._mobilePanelRailEnabled && activeEntry.node.isConnected
          && this._mobilePanelRailActiveKey === activeEntry.key) {
          this._scrollToRailEntry(activeEntry, {
            behavior: this.#animateInitialRail && !this._mobilePanelRailChosen
              ? 'instant' : 'smooth',
          });
        }
      });
    }
    this.#scheduleInitialRailTransition();
  }

  #scheduleInitialRailTransition() {
    if (!this.#animateInitialRail || this.#initialRailComplete
      || this.clientWidth <= 0) return;
    let target = this._mobilePanelEntries?.find(
      (entry) => entry.panelType === this._mobilePanelRailInitialType,
    );
    if (!target) return;
    let signature = this._mobilePanelEntries.map((entry) => entry.key).join('|');
    if (this.#initialRailTimer && signature === this.#initialRailSignature) return;
    clearTimeout(this.#initialRailTimer);
    this.#initialRailSignature = signature;
    let reduced = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    this.#initialRailTimer = setTimeout(() => {
      this.#initialRailTimer = null;
      if (!this.isConnected || !this._mobilePanelRailEnabled) return;
      this.#initialRailComplete = true;
      if (this._mobilePanelRailIntent || this._mobilePanelRailChosen) return;
      this.scrollToPanel(target.id, { layout: target.layout });
    }, reduced ? 0 : 300);
  }

  _collectMobilePanelEntries(layout, entries = [], visited = new Set()) {
    if (!layout || visited.has(layout) || !layout.$?.layoutTree) return entries;
    visited.add(layout);
    this._mobilePanelRailLayouts ||= new Set();
    this._mobilePanelRailLayouts.add(layout);
    if (layout !== this) {
      this._mobilePanelRailTreeListeners ||= new Map();
      if (!this._mobilePanelRailTreeListeners.has(layout)) {
        let listener = () => this._scheduleMobilePanelRailSync();
        this._mobilePanelRailTreeListeners.set(layout, listener);
        layout.addEventListener('layout-change', listener);
      }
    }
    let mobileProjection = LayoutTree.resolveMobileDrawerLayout(layout.$.layoutTree, {
      fallbackBehavior: layout._getRootBehavior(),
      resolvePanelBehavior: (panel, branchBehavior) => {
        let typeBehavior = layout.$.panelTypes[panel.panelType]?.behavior || {};
        return LayoutTree.getNodeBehavior(
          panel,
          LayoutTree.normalizeLayoutBehavior(typeBehavior, branchBehavior),
        );
      },
    });
    let swipeControlById = new Map(mobileProjection.panels.map((panel) => [panel.id, panel.swipeControl]));
    let layoutNodes = Array.from(layout.querySelectorAll('layout-node'))
      .filter((candidate) => candidate.closest('panel-layout') === layout);
    for (let candidate of layoutNodes) {
      candidate.setAttribute('mobile-panel-rail-item', '');
      candidate.removeAttribute('mobile-panel-container');
      candidate.removeAttribute('mobile-panel-rail-excluded');
      candidate.style.removeProperty('--sn-mobile-panel-rail-index');
    }
    for (let panel of LayoutTree.collectPanels(layout.$.layoutTree)) {
      let node = layoutNodes.find((candidate) => candidate.$?.nodeId === panel.id);
      if (!node) continue;
      let config = layout.$.panelTypes[panel.panelType] || {};
      let nestedLayout = config.mobilePanelContainer
        ? node.querySelector('panel-layout[mobile-panel-rail-child]')
        : null;
      if (nestedLayout) {
        node.setAttribute('mobile-panel-container', '');
        nestedLayout.setAttribute('mobile-panel-rail-child', '');
        this._collectMobilePanelEntries(nestedLayout, entries, visited);
        continue;
      }
      if (swipeControlById.get(panel.id) === 'none') {
        node.removeAttribute('mobile-panel-rail-item');
        node.setAttribute('mobile-panel-rail-excluded', '');
        node.style.removeProperty('--sn-mobile-panel-rail-index');
        continue;
      }
      this._mobilePanelRailOwnerKeys ||= new WeakMap();
      let ownerKey = this._mobilePanelRailOwnerKeys.get(layout);
      if (!ownerKey) {
        this._mobilePanelRailOwnerCounter = (this._mobilePanelRailOwnerCounter || 0) + 1;
        ownerKey = `layout-${this._mobilePanelRailOwnerCounter}`;
        this._mobilePanelRailOwnerKeys.set(layout, ownerKey);
      }
      let key = `${ownerKey}:${panel.id}`;
      entries.push({
        key,
        id: panel.id,
        panelType: panel.panelType,
        layout,
        node,
        title: config.title || panel.panelType,
      });
    }
    return entries;
  }

  _syncMobilePanelRailSize() {
    if (!this._mobilePanelRailEnabled) return;
    let size = this.clientWidth;
    if (size <= 0 || size === this._mobilePanelRailSize) return;
    this._mobilePanelRailSize = size;
    this.style.setProperty('--sn-mobile-panel-rail-slide-size', `${size}px`);
    let key = this.ref.mobilePanelRail?.querySelector('[aria-current="page"]')?.dataset.mobilePanelId;
    let entry = this._mobilePanelEntries?.find((item) => item.key === key);
    if (!entry) return;
    let schedule = globalThis.requestAnimationFrame || ((callback) => setTimeout(callback, 0));
    schedule(() => {
      if (!entry.node.isConnected || !this._mobilePanelRailEnabled
        || this._mobilePanelRailActiveKey !== entry.key) return;
      let railRect = this.getBoundingClientRect();
      let panelRect = entry.node.getBoundingClientRect();
      this.scrollTo({
        left: this.scrollLeft + panelRect.left - railRect.left,
        behavior: 'instant',
      });
    });
  }

  _scheduleMobilePanelRailSelection() {
    if (!this._mobilePanelRailEnabled) return;
    clearTimeout(this._mobilePanelRailTimer);
    this._mobilePanelRailTimer = setTimeout(this._settleMobilePanelRailSelection, 140);
  }

  _settleMobilePanelRailSelection = () => {
    if (!this._mobilePanelRailEnabled || !this._mobilePanelEntries?.length) {
      // The row is gone, so a thumb that was on it can no longer decide
      // anything; a pending intent must not credit a later library scroll.
      this._mobilePanelRailIntent = false;
      return;
    }
    let rail = this.getBoundingClientRect();
    let center = rail.left + rail.width / 2;
    let nearest = this._mobilePanelEntries
      .map((entry) => ({
        entry,
        rect: entry.node.getBoundingClientRect(),
      }))
      .filter(({ rect }) => rect.width > 0 && rect.right > rail.left && rect.left < rail.right)
      .sort((a, b) => Math.abs(a.rect.left + a.rect.width / 2 - center)
        - Math.abs(b.rect.left + b.rect.width / 2 - center))[0]?.entry;
    if (!nearest) return;
    // Landing somewhere else after a thumb is a decision; landing somewhere
    // else because the library re-anchored the row is not.
    if (this._mobilePanelRailIntent) this._mobilePanelRailChosen = true;
    this._mobilePanelRailIntent = false;
    this._setMobilePanelRailActive(nearest.key);
  }
  registerPanelType(name, config) {
    ensureMaterialSymbols([config.icon || 'dashboard']);
    this.$.panelTypes = {
      ...this.$.panelTypes,
      [name]: config,
    };
  }

  initCallback() {
    ensureMaterialSymbols(['dashboard', 'chevron_left', 'chevron_right']);
    this._loadLayout();


    this.addEventListener('layout-change', () => this._saveLayout());


    this.addEventListener('panel-type-menu', (e) => this._onPanelTypeMenu(e));
    this.addEventListener('panel-type-select', (e) => this._onPanelTypeSelect(e));
    this.addEventListener('panel-fullscreen', (e) => this._onPanelFullscreen(e));
    this.addEventListener('panel-collapse-toggle', (e) => this._onPanelCollapseToggle(e));
    this.addEventListener('panel-menu-action', (e) => this._onPanelMenuAction(e));
    this.addEventListener('panel-close', (e) => this._onPanelClose(e));
    this._drawerPointerMoveHandler = (e) => this._onDrawerPointerMove(e);
    this._drawerPointerUpHandler = (e) => this._onDrawerPointerUp(e);
    this._drawerPointerCancelHandler = (e) => this._onDrawerPointerCancel(e);
    this._drawerRailPointerDownHandler = (e) => this._onDrawerRailPointerDown(e);
    this._drawerRailPointerOverHandler = (e) => this._onDrawerRailHover(e);
    this._drawerClickCaptureHandler = (e) => this._onDrawerClickCapture(e);
    // Tab trap active only while a modal drawer is open (_drawerModalNode).
    this._drawerKeydownTrapHandler = (e) => this._onDrawerKeydownTrap(e);
    this._drawerModalNode = null;
    this._drawerModalInerted = null;
    // Escape ownership is coordinated per document (see the module-level
    // DRAWER_ESCAPE_CONTEXTS block); each instance only registers itself.
    // Monotonic stamp of the last drawer open on this layout; used as the
    // "topmost interactive layer" tiebreak when neither the event path nor
    // the focus chain identifies the Escape owner.
    this._drawerActivityStamp = 0;
    // The element that was focused when the drawer was opened; restored on
    // close so keyboard state does not stay trapped inside the closed panel.
    // Cleared whenever the last open drawer closes, so a later independent
    // opening never restores focus to a stale opener.
    this._drawerFocusReturnTarget = null;


    this._resizeFallback = () => {
      this._cancelDrawerGestureOnGeometryChange();
      this._syncMobilePanelRailSize();
      this._scheduleResponsiveLayout();
      scheduleLayoutPeerGroupRefresh(this._layoutPeerGroup);
    };
    if (typeof ResizeObserver !== 'undefined') {
      this._resizeObserver = new ResizeObserver(() => {
        this._cancelDrawerGestureOnGeometryChange();
        this._syncMobilePanelRailSize();
        this._scheduleResponsiveLayout();
        scheduleLayoutPeerGroupRefresh(this._layoutPeerGroup);
      });
    }
  }

  // A rotation or window resize during a drag invalidates the gesture: its
  // width was measured at pointerdown, and the surface under the finger has
  // moved. Platform drawers cancel here, and leaving the drag alive would let
  // a stale width decide the commit. This is the pointercancel path, so the
  // drawer returns to exactly the state it had when the gesture began.
  _cancelDrawerGestureOnGeometryChange() {
    let gesture = this._drawerGesture;
    if (!gesture) return false;
    gesture.target?.releasePointerCapture?.(gesture.pointerId);
    if (!gesture.pending) {
      this._clearDrawerDrag(gesture.dock);
    }
    this._ignoreNextDrawerClick = null;
    this._drawerGesture = null;
    this._setDrawerOpen(gesture.dock, gesture.startOpen, gesture.panelId);
    return true;
  }

  // True when the viewport no longer has the inline size this gesture started
  // on, which is what a rotation or a window resize does. A two-pixel
  // tolerance keeps layout rounding from cancelling ordinary drags.
  _drawerGestureGeometryChanged(gesture) {
    if (!gesture || gesture.pending) return false;
    let startWidth = gesture.viewportWidth;
    if (!startWidth) return false;
    let current = this._getDrawerViewportWidth();
    if (!current) return false;
    return Math.abs(current - startWidth) > DRAWER_GEOMETRY_TOLERANCE_PX;
  }

  _connectLayoutLifecycle() {
    if (this._layoutConnectionActive) return;
    this._layoutConnectionActive = true;
    this.addEventListener('pointermove', this._drawerPointerMoveHandler);
    this.addEventListener('pointerup', this._drawerPointerUpHandler);
    this.addEventListener('pointercancel', this._drawerPointerCancelHandler);
    this.addEventListener('pointerdown', this._drawerRailPointerDownHandler);
    this.addEventListener('pointerover', this._drawerRailPointerOverHandler);
    this.addEventListener('mouseover', this._drawerRailPointerOverHandler);
    this.addEventListener('click', this._drawerClickCaptureHandler, true);
    this.addEventListener('keydown', this._drawerKeydownTrapHandler);
    registerDrawerEscapeListener(this);
    if (this._resizeObserver) {
      this._resizeObserver.observe(this);
    }
    // The window listener is attached even when an observer exists: rotation
    // reaches it in the same turn as the event, while a ResizeObserver
    // callback lands on a later frame. A pointerup delivered in between would
    // otherwise commit a drag against the new geometry.
    if (this._resizeFallback && typeof window !== 'undefined') {
      window.addEventListener('resize', this._resizeFallback);
    }
  }

  _disconnectLayoutLifecycle() {
    if (!this._layoutConnectionActive) return;
    this._layoutConnectionActive = false;
    this._resizeObserver?.disconnect();
    unregisterDrawerEscapeListener(this);
    if (this._resizeFallback && typeof window !== 'undefined') {
      window.removeEventListener('resize', this._resizeFallback);
    }
    this.removeEventListener('pointermove', this._drawerPointerMoveHandler);
    this.removeEventListener('pointerup', this._drawerPointerUpHandler);
    this.removeEventListener('pointercancel', this._drawerPointerCancelHandler);
    this.removeEventListener('pointerdown', this._drawerRailPointerDownHandler);
    this.removeEventListener('pointerover', this._drawerRailPointerOverHandler);
    this.removeEventListener('mouseover', this._drawerRailPointerOverHandler);
    this.removeEventListener('click', this._drawerClickCaptureHandler, true);
    this.removeEventListener('keydown', this._drawerKeydownTrapHandler);
  }

  disconnectedCallback() {
    clearTimeout(this.#initialRailTimer);
    this.#initialRailTimer = null;
    this.removeEventListener('scroll', this.$.onMobilePanelRailScroll);
    this.removeEventListener('scrollend', this._settleMobilePanelRailSelection);
    this.removeEventListener('layout-change', this._scheduleMobilePanelRailSync);
    this.removeEventListener('layout-ui-panel-open', this._scheduleMobilePanelRailSync);
    this.removeEventListener('layout-ui-panel-close', this._scheduleMobilePanelRailSync);
    clearTimeout(this._mobilePanelRailTimer);
    this._mobilePanelRailPanelObserver?.disconnect();
    this._mobilePanelRailPanelObserver = null;
    if (this._mobilePanelRailSyncFrame) {
      let cancel = globalThis.cancelAnimationFrame || clearTimeout;
      cancel(this._mobilePanelRailSyncFrame);
      this._mobilePanelRailSyncFrame = 0;
    }
    this._endCompositionFullscreen();
    NATIVE_RAIL_LAYOUTS.delete(this);
    this._unregisterPeerGroup();
    // A disconnected layout must not leave role/aria-modal/tabindex or inert
    // behind on nodes that outlive it (they get re-inserted elsewhere).
    this._clearDrawerModal();
    this._disconnectLayoutLifecycle();
    if (this._responsiveFrame && typeof cancelAnimationFrame !== 'undefined') {
      cancelAnimationFrame(this._responsiveFrame);
      this._responsiveFrame = 0;
    }
    if (this._connectedLayoutRefreshFrame && typeof cancelAnimationFrame !== 'undefined') {
      cancelAnimationFrame(this._connectedLayoutRefreshFrame);
      this._connectedLayoutRefreshFrame = 0;
    }
    if (this._responsiveProjectionRetryFrame && typeof cancelAnimationFrame !== 'undefined') {
      cancelAnimationFrame(this._responsiveProjectionRetryFrame);
      this._responsiveProjectionRetryFrame = 0;
    }
    this._responsiveProjectionRetryCount = 0;
    this._clearDrawerRailPeek();
    super.disconnectedCallback?.();
  }

  renderCallback() {
    this._renderRoot();
    this._scheduleResponsiveLayout();
    this.sub('@layout-peer-group', () => this._syncPeerGroupRegistration());
    this.sub('@fullscreen-scope', () => {
      this._endCompositionFullscreen();
      this._exitLocalFullscreen();
    });
    this.sub('layoutTree', () => {
      this._endCompositionFullscreen();
      this._renderRoot();
      this._scheduleResponsiveLayout();
      this._scheduleMobilePanelRailSync();
      this.dispatchEvent(new CustomEvent('layout-change', {
        bubbles: true,
        composed: true,
        detail: { layout: this, layoutTree: this.$.layoutTree },
      }));

      if (this.$.fullscreenPanelId) {

        if (typeof requestAnimationFrame !== 'undefined') {
          requestAnimationFrame(() => {
            if (this._fullscreenComposition) return;
            let allPanels = this._ownedPanelNodes();

            let panelExists = Array.from(allPanels).some(
              (p) => p.$.nodeId === this.$.fullscreenPanelId
            );
            if (panelExists) {
              this._updateTabItems(allPanels, this.$.fullscreenPanelId);
            } else {

              this.$.fullscreenPanelId = null;
              this.$.hasFullscreenTabs = false;
              this.$.tabItems = [];
              allPanels.forEach((p) => {
                p.removeAttribute('fullscreen');
                p.$.isFullscreen = false;
                this.#setPanelVisible(p, true);
              });
            }
          });
        }
      }
    });
  }

  _loadLayout() {
    let storageKey = this.$['@storage-key'];


    if (storageKey && typeof localStorage !== 'undefined') {
      let stored = localStorage.getItem(storageKey);
      if (stored) {
        try {
          this.$.layoutTree = LayoutTree.deserialize(stored);
          return;
        } catch (e) {
          void e;
        }
      }
    }


    let layoutAttr = this.getAttribute('layout');
    if (layoutAttr) {
      try {
        this.$.layoutTree = JSON.parse(layoutAttr);
        return;
      } catch (e) {
        void e;
      }
    }


    this.$.layoutTree = LayoutTree.createPanel('default');
  }

  _saveLayout() {
    let storageKey = this.$['@storage-key'];
    if (storageKey && this.$.layoutTree && typeof localStorage !== 'undefined') {
      localStorage.setItem(storageKey, LayoutTree.serialize(this.$.layoutTree));
    }
  }

  _getAttributeBehavior() {
    let autoCollapseAttr = this.getAttribute('auto-collapse');
    let autoCollapse = autoCollapseAttr === null
      ? this.$['@auto-collapse'] !== false
      : autoCollapseAttr !== 'false' && autoCollapseAttr !== 'never';
    return LayoutTree.normalizeLayoutBehavior({
      minInlineSize: this.getAttribute('min-panel-inline-size') || this.$['@min-panel-inline-size'],
      minBlockSize: this.getAttribute('min-panel-block-size') || this.$['@min-panel-block-size'],
      collapse: autoCollapse ? 'auto' : 'never',
      overflow: this.getAttribute('overflow-mode') || this.$['@overflow-mode'],
      responsiveMode: this.getAttribute('responsive-mode') || this.$['@responsive-mode'],
      responsiveBreakpoint: this.getAttribute('responsive-breakpoint') || this.$['@responsive-breakpoint'],
      swipeControl: this.getAttribute('swipe-control') || this.$['@swipe-control'],
      drawerHoverOpen: this.getAttribute('drawer-hover-open') === null
        ? this.$['@drawer-hover-open']
        : this.getAttribute('drawer-hover-open') !== 'false',
    });
  }

  _getRootBehavior() {
    return LayoutTree.normalizeLayoutBehavior(this.$.layoutBehavior || {}, this._getAttributeBehavior());
  }

  _renderRoot() {
    if (!this.$.layoutTree || !this.ref.root) return;

    let rootNodes = Array.from(this.ref.root.children)
      .filter((child) => child.localName === 'layout-node');
    let rootNode = rootNodes.find((node) => node.$?.nodeId === this.$.layoutTree.id);
    if (!rootNode) {
      let promotedRoot = Array.from(this.ref.root.querySelectorAll('layout-node'))
        .find((node) => node.$?.nodeId === this.$.layoutTree.id);
      if (promotedRoot) {
        if (promotedRoot.parentElement !== this.ref.root) {
          suspendLayoutSubtree(promotedRoot, { reason: 'layout-move' });
          try {
            this.ref.root.insertBefore(promotedRoot, rootNodes[0] || null);
          } finally {
            resumeLayoutSubtree(promotedRoot, { reason: 'layout-move' });
          }
        }
        rootNode = promotedRoot;
      }
    }
    if (!rootNode) {
      let reusableRoot = rootNodes.find((node) => {
        let nodeId = node.$?.nodeId;
        return nodeId && LayoutTree.findNode(this.$.layoutTree, nodeId);
      });
      if (reusableRoot) {
        rootNode = document.createElement('layout-node');
        this.ref.root.insertBefore(rootNode, reusableRoot);
      }
    }
    if (!rootNode) {
      rootNode = rootNodes[0];
    }
    if (!rootNode) {
      rootNode = document.createElement('layout-node');
      this.ref.root.appendChild(rootNode);
    }

    let chromeEnabled = this.$.panelChrome !== false;
    rootNode.$.panelChrome = chromeEnabled;
    rootNode.setAttribute('panel-chrome', chromeEnabled ? 'default' : 'none');
    rootNode.$.nodeData = this.$.layoutTree;

    for (let node of Array.from(this.ref.root.children)) {
      if (node.localName === 'layout-node' && node !== rootNode) {
        node.remove();
      }
    }
    this._syncLayoutPeerState();
  }

  _syncPeerGroupRegistration() {
    let nextGroup = normalizeLayoutPeerGroup(this.getAttribute('layout-peer-group') || this.$?.['@layout-peer-group']);
    let previousGroup = this._layoutPeerGroup || '';
    if (previousGroup === nextGroup) {
      this._syncLayoutPeerState();
      return;
    }

    if (previousGroup) {
      let previousLayouts = LAYOUT_PEER_GROUPS.get(previousGroup);
      previousLayouts?.delete(this);
      if (!previousLayouts?.size) LAYOUT_PEER_GROUPS.delete(previousGroup);
      scheduleLayoutPeerGroupRefresh(previousGroup);
    }

    this._layoutPeerGroup = nextGroup;
    if (nextGroup) {
      if (!LAYOUT_PEER_GROUPS.has(nextGroup)) LAYOUT_PEER_GROUPS.set(nextGroup, new Set());
      LAYOUT_PEER_GROUPS.get(nextGroup).add(this);
      scheduleLayoutPeerGroupRefresh(nextGroup);
    }
    this._syncLayoutPeerState();
  }

  _unregisterPeerGroup() {
    let group = this._layoutPeerGroup || '';
    if (!group) return;
    let layouts = LAYOUT_PEER_GROUPS.get(group);
    layouts?.delete(this);
    if (!layouts?.size) LAYOUT_PEER_GROUPS.delete(group);
    this._layoutPeerGroup = '';
    scheduleLayoutPeerGroupRefresh(group);
  }

  _syncLayoutPeerState() {
    let group = this._layoutPeerGroup || '';
    let layouts = group ? Array.from(LAYOUT_PEER_GROUPS.get(group) || []) : [];
    let peerInfo = group && isVisibleLayoutPeer(this)
      ? resolvePeerCollapseInfo(this, layouts)
      : { hasPeers: false, direction: 'horizontal', slot: 'first' };

    toggleAttributeIfChanged(this, 'layout-peer-active', peerInfo.hasPeers);
    syncOptionalAttribute(this, 'layout-peer-collapse-dir', peerInfo.hasPeers ? peerInfo.direction : '');
    syncOptionalAttribute(this, 'layout-peer-collapse-side', peerInfo.hasPeers ? peerInfo.slot : '');

    let rootNode = this.ref.root?.querySelector?.(':scope > layout-node');
    if (!rootNode?.$) {
      toggleAttributeIfChanged(this, 'root-collapsed', false);
      syncOptionalAttribute(this, 'root-collapse-dir', '');
      syncOptionalAttribute(this, 'root-collapse-side', '');
      return;
    }

    rootNode.$.hasLayoutPeers = peerInfo.hasPeers;
    rootNode.$.peerCollapseDirection = peerInfo.direction;
    rootNode.$.peerCollapseSlot = peerInfo.slot;
    rootNode.$.peerCollapseGroup = group;
    rootNode._updatePanelInfo?.();

    let rootCollapsed = rootNode.getAttribute('node-type') === 'panel' && Boolean(rootNode.$.isCollapsed);
    toggleAttributeIfChanged(this, 'root-collapsed', rootCollapsed);
    syncOptionalAttribute(this, 'root-collapse-dir', rootCollapsed ? rootNode.$.collapseDirection : '');
    syncOptionalAttribute(this, 'root-collapse-side', rootCollapsed ? rootNode.$.collapseSlot : '');
  }

  refreshResponsiveLayout() {
    this._applyResponsiveLayout();
  }

  _scheduleResponsiveLayout() {
    if (typeof requestAnimationFrame === 'undefined') {
      this._applyResponsiveLayout();
      return;
    }
    if (this._responsiveFrame) return;
    this._responsiveFrame = requestAnimationFrame(() => {
      this._responsiveFrame = 0;
      this._applyResponsiveLayout();
    });
  }

  _scheduleConnectedLayoutRefresh() {
    this._scheduleResponsiveLayout();
    scheduleLayoutPeerGroupRefresh(this._layoutPeerGroup);
    if (typeof requestAnimationFrame === 'undefined' || this._connectedLayoutRefreshFrame) return;
    this._connectedLayoutRefreshFrame = requestAnimationFrame(() => {
      this._connectedLayoutRefreshFrame = 0;
      if (!this.isConnected) return;
      this._scheduleResponsiveLayout();
      scheduleLayoutPeerGroupRefresh(this._layoutPeerGroup);
    });
  }

  _applyResponsiveLayout() {
    if (this._fullscreenComposition) return;
    if (!this.$.layoutTree || !this.isConnected) return;
    let behavior = this._getRootBehavior();
    let rect = this.getBoundingClientRect();
    let tree = this.$.layoutTree;
    let resolvePanelBehavior = (node, branchBehavior) => {
      let typeBehavior = this.$.panelTypes[node.panelType]?.behavior || {};
      return LayoutTree.getNodeBehavior(node, LayoutTree.normalizeLayoutBehavior(typeBehavior, branchBehavior));
    };
    let layoutMinSize = LayoutTree.resolveLayoutMinSize(tree, {
      fallbackBehavior: behavior,
      resolvePanelBehavior,
    });
    let responsiveState = LayoutTree.resolveResponsiveLayoutState(behavior, {
      inlineSize: rect.width,
      blockSize: rect.height,
      layoutMinSize,
    });

    setAttributeIfChanged(this, 'responsive-mode', behavior.responsiveMode);
    setAttributeIfChanged(this, 'swipe-control', behavior.swipeControl);
    setAttributeIfChanged(this, 'overflow-mode', behavior.overflow);
    toggleAttributeIfChanged(this, 'responsive-active', responsiveState.responsiveActive);
    toggleAttributeIfChanged(this, 'scroll-inline-active', responsiveState.scrollInline);
    toggleAttributeIfChanged(this, 'scroll-block-active', responsiveState.scrollBlock);
    for (let [name, value] of Object.entries(responsiveState.cssVars)) {
      setStylePropertyIfChanged(this.style, name, value);
    }
    this._syncFullscreenBounds();
    this._lastResponsiveState = responsiveState;
    this._lastDrawerBehavior = behavior;
    this._syncDrawerProjection(responsiveState, behavior, tree);

    if (this.$.fullscreenPanelId) return;

    let compressionChanged = responsiveState.collapseAllowed
      ? LayoutTree.applyPriorityCompression(tree, {
        inlineSize: rect.width,
        blockSize: rect.height,
        fallbackBehavior: behavior,
      }, {
        fallbackBehavior: behavior,
        resolvePanelBehavior,
      })
      : LayoutTree.clearPriorityCompression(tree);
    if (compressionChanged) {
      this._renderRoot();
      this._scheduleResponsiveLayout();
      return;
    }

    if (!responsiveState.collapseAllowed) {
      if (this._clearAutoCollapsedPanels(tree)) {
        this.$.layoutTree = { ...tree };
        this._saveLayout();
      }
      return;
    }

    if (this._restoreAutoCollapsedPanels(tree)) {
      this.$.layoutTree = { ...tree };
      this._saveLayout();
      this._scheduleResponsiveLayout();
      return;
    }

    let candidates = this._collectAutoCollapseCandidates(tree, behavior)
      .sort((a, b) => a.behavior.importance - b.behavior.importance);

    for (let candidate of candidates) {
      let node = LayoutTree.findNode(tree, candidate.node.id);
      if (!node || node.collapsed || !this._canAutoCollapseNode(tree, node, candidate.behavior)) continue;
      node.collapsed = true;
      node.autoCollapsed = true;
      node.manualExpanded = false;
      this.$.layoutTree = { ...tree };
      this._saveLayout();
      this._scheduleResponsiveLayout();
      return;
    }
  }

  _collectAutoCollapseCandidates(tree, fallbackBehavior) {
    let candidates = [];
    let walk = (node, fallback) => {
      if (!node) return;
      let branchBehavior = LayoutTree.getNodeBehavior(node, fallback);
      if (node.type === 'panel') {
        let typeBehavior = this.$.panelTypes[node.panelType]?.behavior || {};
        let behavior = LayoutTree.getNodeBehavior(node, LayoutTree.normalizeLayoutBehavior(typeBehavior, branchBehavior));
        let panelNode = this._findPanelNode(node.id);
        if (!panelNode || node.collapsed) return;
        let rect = panelNode.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;
        if (rect.width < behavior.minInlineSize || rect.height < behavior.minBlockSize) {
          candidates.push({ node, behavior, rect });
        }
        return;
      }
      walk(node.first, branchBehavior);
      walk(node.second, branchBehavior);
    };
    walk(tree, fallbackBehavior);
    return candidates;
  }

  _restoreAutoCollapsedPanels(tree) {
    let changed = false;
    let walk = (node, fallback) => {
      if (!node) return;
      let branchBehavior = LayoutTree.getNodeBehavior(node, fallback);
      if (node.type === 'panel') {
        let typeBehavior = this.$.panelTypes[node.panelType]?.behavior || {};
        let behavior = LayoutTree.getNodeBehavior(node, LayoutTree.normalizeLayoutBehavior(typeBehavior, branchBehavior));
        if (
          node.collapsed &&
          node.autoCollapsed &&
          this._hasExpandedSpace(tree, node, behavior) &&
          this._canRestoreAutoCollapsedPanel(tree, node)
        ) {
          node.collapsed = false;
          node.autoCollapsed = false;
          changed = true;
        }
        return;
      }
      walk(node.first, branchBehavior);
      walk(node.second, branchBehavior);
    };
    walk(tree, this._getRootBehavior());
    return changed;
  }

  _clearAutoCollapsedPanels(tree) {
    let changed = false;
    let walk = (node) => {
      if (!node) return;
      if (node.type === 'panel') {
        if (node.autoCollapsed) {
          node.collapsed = false;
          node.autoCollapsed = false;
          changed = true;
        }
        return;
      }
      walk(node.first);
      walk(node.second);
    };
    walk(tree);
    return changed;
  }

  _canAutoCollapseNode(tree, node, behavior) {
    if (behavior.collapse !== 'auto') return false;
    if (node.manualExpanded) return false;
    let parentInfo = LayoutTree.findParent(tree, node.id);
    if (!parentInfo) return false;
    let sibling = parentInfo.which === 'first' ? parentInfo.parent.second : parentInfo.parent.first;
    return !sibling?.collapsed;
  }

  _hasExpandedSpace(tree, node, behavior) {
    let parentInfo = LayoutTree.findParent(tree, node.id);
    let rect = this.getBoundingClientRect();
    let inlineSize = rect.width;
    let blockSize = rect.height;

    if (parentInfo) {
      let parentNode = this._findLayoutNode(parentInfo.parent.id);
      let parentRect = parentNode?.getBoundingClientRect();
      if (parentRect?.width > 0 && parentRect?.height > 0) {
        let ratio = parentInfo.parent.ratio || 0.5;
        let share = parentInfo.which === 'first' ? ratio : 1 - ratio;
        if (parentInfo.parent.direction === 'horizontal') {
          inlineSize = parentRect.width * share;
          blockSize = parentRect.height;
        } else {
          inlineSize = parentRect.width;
          blockSize = parentRect.height * share;
        }
      }
    }

    return inlineSize >= behavior.minInlineSize * 1.08 && blockSize >= behavior.minBlockSize * 1.08;
  }

  _canRestoreAutoCollapsedPanel(tree, targetNode) {
    let rect = this.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    return LayoutTree.branchFitsExpandedState(
      tree,
      rect.width,
      rect.height,
      {
        fallbackBehavior: this._getRootBehavior(),
        restoringNodeId: targetNode.id,
        resolvePanelBehavior: (node, branchBehavior) => {
          let typeBehavior = this.$.panelTypes[node.panelType]?.behavior || {};
          return LayoutTree.getNodeBehavior(
            node,
            LayoutTree.normalizeLayoutBehavior(typeBehavior, branchBehavior)
          );
        },
      }
    );
  }

  _syncDrawerProjection(responsiveState, behavior, tree) {
    let active = Boolean(responsiveState.drawerActive) && !this._isFullscreenActive();
    toggleAttributeIfChanged(this, 'drawer-mode-active', active);
    if (!active) {
      this._clearDrawerProjection();
      return true;
    }

    let projection = LayoutTree.resolveMobileDrawerLayout(tree, {
      fallbackBehavior: behavior,
      resolvePanelBehavior: (node, branchBehavior) => {
        let typeBehavior = this.$.panelTypes[node.panelType]?.behavior || {};
        return LayoutTree.getNodeBehavior(
          node,
          LayoutTree.normalizeLayoutBehavior(typeBehavior, branchBehavior)
        );
      },
    });
    this._drawerProjection = projection;

    let hasStart = projection.startPanelIds.length > 0;
    let hasEnd = projection.endPanelIds.length > 0;
    let startPanelId = this._resolveDrawerPanelId('start', projection.startPanelIds);
    let endPanelId = this._resolveDrawerPanelId('end', projection.endPanelIds);
    let startOpen = hasStart && this.$.drawerStartOpen;
    let endOpen = hasEnd && this.$.drawerEndOpen;
    let startRail = projection.panels.some((panel) => panel.dock === 'start' && panel.swipeControl === 'rail');
    let endRail = projection.panels.some((panel) => panel.dock === 'end' && panel.swipeControl === 'rail');
    toggleAttributeIfChanged(this, 'drawer-start-open', startOpen);
    toggleAttributeIfChanged(this, 'drawer-end-open', endOpen);
    toggleAttributeIfChanged(this, 'drawer-start-rail', startRail);
    toggleAttributeIfChanged(this, 'drawer-end-rail', endRail);
    if (startPanelId) {
      setAttributeIfChanged(this, 'drawer-start-panel-id', startPanelId);
    } else {
      this.removeAttribute('drawer-start-panel-id');
    }
    if (endPanelId) {
      setAttributeIfChanged(this, 'drawer-end-panel-id', endPanelId);
    } else {
      this.removeAttribute('drawer-end-panel-id');
    }
    if (projection.primaryPanelId) {
      setAttributeIfChanged(this, 'drawer-primary-panel-id', projection.primaryPanelId);
    } else {
      this.removeAttribute('drawer-primary-panel-id');
    }

    let panelMap = new Map(projection.panels.map((panel) => [panel.id, panel]));
    let matchedPanelIds = new Set();
    for (let node of getOwnedLayoutNodes(this)) {
      let panel = panelMap.get(node.$?.nodeId || node.$?.nodeData?.id);
      if (!panel) {
        this._clearDrawerNode(node);
        continue;
      }
      matchedPanelIds.add(panel.id);
      let isGroup = !panel.panelType
        && (node.$?.isSplit || node.getAttribute?.('node-type') === 'split');
      toggleAttributeIfChanged(node, 'drawer-group', isGroup);
      setAttributeIfChanged(node, 'mobile-dock', panel.dock);
      toggleAttributeIfChanged(node, 'drawer-primary', panel.dock === 'primary');
      let open = (
        (panel.dock === 'start' && startOpen && panel.id === startPanelId) ||
        (panel.dock === 'end' && endOpen && panel.id === endPanelId)
      );
      let rail = panel.swipeControl === 'rail' && (panel.dock === 'start' || panel.dock === 'end');
      this._syncDrawerNodeInteractionState(node, panel, open, rail);
      if (isGroup) {
        node.dataset.drawerDock = panel.dock;
        node.dataset.drawerPanelId = panel.id;
        node.dataset.swipeControl = panel.swipeControl;
      }
      toggleAttributeIfChanged(
        node,
        'drawer-active-panel',
        (panel.dock === 'start' && panel.id === startPanelId) ||
          (panel.dock === 'end' && panel.id === endPanelId)
      );
      toggleAttributeIfChanged(node, 'drawer-open', open);
      if (panel.dock === 'start' || panel.dock === 'end') {
        let closedTranslate = this._getDrawerClosedTranslate(panel.dock, panel.swipeControl, open);
        let translate = open ? '0%' : closedTranslate;
        setStylePropertyIfChanged(
          node.style,
          '--sn-layout-drawer-translate',
          translate
        );
        setImportantStylePropertyIfChanged(node.style, 'transform', drawerTranslateTransform(translate));
        if (panel.dock === 'start') {
          setStylePropertyIfChanged(
            node.style,
            'inset-inline-start',
            '0px'
          );
          node.style.removeProperty('inset-inline-end');
        } else {
          setStylePropertyIfChanged(
            node.style,
            'inset-inline-end',
            '0px'
          );
          node.style.removeProperty('inset-inline-start');
        }
      } else {
        node.style.removeProperty('--sn-layout-drawer-translate');
        node.style.removeProperty('transform');
        node.style.removeProperty('inset-inline-start');
        node.style.removeProperty('inset-inline-end');
      }
    }
    this._syncNativeRailRegions();
    this._scheduleDrawerRailPeek(startOpen, endOpen);
    // A projection can be rebuilt while a drawer is already open (rotation,
    // peer refresh, mode switch). The DOM state is re-applied above, so the
    // modal contract has to follow: otherwise the drawer comes back open with
    // a live background, no role and no focus trap.
    let openDock = startOpen ? 'start' : endOpen ? 'end' : '';
    if (openDock) {
      this._drawerActivityStamp = ++drawerActivitySeq;
      this._applyDrawerModal(openDock);
    } else if (this._drawerModalNode) {
      this._clearDrawerModal();
    }
    let ready = matchedPanelIds.size === projection.panels.length;
    if (ready) {
      this._responsiveProjectionRetryCount = 0;
    } else {
      this._scheduleResponsiveProjectionRetry();
    }
    return ready;
  }

  _scheduleResponsiveProjectionRetry() {
    if (
      !this.isConnected ||
      typeof requestAnimationFrame === 'undefined' ||
      this._responsiveProjectionRetryFrame ||
      (this._responsiveProjectionRetryCount || 0) >= 12
    ) return;
    this._responsiveProjectionRetryCount = (this._responsiveProjectionRetryCount || 0) + 1;
    this._responsiveProjectionRetryFrame = requestAnimationFrame(() => {
      this._responsiveProjectionRetryFrame = 0;
      if (this.isConnected) this._scheduleResponsiveLayout();
    });
  }

  _clearDrawerProjection() {
    // Single teardown path: every route that leaves drawer mode (breakpoint
    // change, mode switch, teardown) releases the modal contract here.
    this._clearDrawerModal();
    this._responsiveProjectionRetryCount = 0;
    if (this._responsiveProjectionRetryFrame && typeof cancelAnimationFrame !== 'undefined') {
      cancelAnimationFrame(this._responsiveProjectionRetryFrame);
      this._responsiveProjectionRetryFrame = 0;
    }
    this._clearDrawerRailPeek();
    this.removeAttribute('drawer-mode-active');
    this.removeAttribute('drawer-start-open');
    this.removeAttribute('drawer-end-open');
    this.removeAttribute('drawer-start-rail');
    this.removeAttribute('drawer-end-rail');
    this.removeAttribute('drawer-primary-panel-id');
    this.removeAttribute('drawer-start-panel-id');
    this.removeAttribute('drawer-end-panel-id');
    this.removeAttribute('drawer-dragging');
    this._drawerProjection = null;
    for (let node of getOwnedLayoutNodes(this, 'layout-node[mobile-dock], layout-node[drawer-open]')) {
      this._clearDrawerNode(node);
    }
    this._clearNativeRailRegions();
  }

  _clearDrawerNode(node) {
    node.removeAttribute('mobile-dock');
    node.removeAttribute('drawer-group');
    node.removeAttribute('drawer-primary');
    node.removeAttribute('drawer-open');
    node.removeAttribute('drawer-active-panel');
    node.removeAttribute('drawer-dragging');
    node.removeAttribute('drawer-expanded');
    node.removeAttribute('drawer-rail');
    node.removeAttribute('drawer-rail-collapsed');
    node.removeAttribute('drawer-hover-open');
    delete node.dataset.drawerDock;
    delete node.dataset.drawerPanelId;
    delete node.dataset.swipeControl;
    this._restoreDrawerNodeCollapseState(node);
    node.style.removeProperty('transform');
    node.style.removeProperty('--sn-layout-drawer-translate');
    node.style.removeProperty('inset-inline-start');
    node.style.removeProperty('inset-inline-end');
    node.style.removeProperty('--sn-layout-rail-count');
    node.style.removeProperty('--sn-layout-rail-index');
  }

  _syncDrawerNodeInteractionState(node, panel, open, rail) {
    let dock = panel.dock;
    toggleAttributeIfChanged(node, 'drawer-rail', rail);
    toggleAttributeIfChanged(node, 'drawer-hover-open', rail && panel.drawerHoverOpen);
    if (dock === 'start' || dock === 'end') {
      node.dataset.drawerDock = dock;
      node.dataset.drawerPanelId = panel.id;
      node.dataset.swipeControl = panel.swipeControl;
    } else {
      delete node.dataset.drawerDock;
      delete node.dataset.drawerPanelId;
      delete node.dataset.swipeControl;
    }
    if (rail && !open) {
      this._setDrawerNodeRail(node, dock);
      return;
    }
    node.removeAttribute('drawer-rail-collapsed');
    node.style.removeProperty('--sn-layout-rail-count');
    node.style.removeProperty('--sn-layout-rail-index');
    this._setDrawerNodeExpanded(node, true);
  }

  // Native R2 rails: same-side collapsed panels share one dock edge as equal
  // vertical regions with a uniform gap. Single owner (this layout's own
  // nodes, deduped by panel identity); no synthetic buttons, no inner/outer
  // cross-layout merging. Rails sit in their natural dock slots; the single
  // shared END column comes from the reserve allocation in Layout.css.js
  // (outer primary stays full-bleed when a nested layout owns END rails),
  // never from negative insets that push nodes under ancestor clipping.
  // Open/close/swipe/focus lifecycle is untouched.
  _syncNativeRailRegions() {
    let layouts = Array.from(new Set([this, ...NATIVE_RAIL_LAYOUTS])).filter((layout) => layout?.isConnected);
    // Nested panel-layouts can live behind a shadow boundary and may not have
    // reached the global registry; include their composed ancestors so both
    // owners participate in one viewport coordinate allocation.
    let host = this.getRootNode?.().host;
    while (host) {
      if (host.tagName === 'PANEL-LAYOUT') layouts.push(host);
      host = host.getRootNode?.().host;
    }
    layouts = Array.from(new Set(layouts)).filter((layout) => layout?.isConnected);
    for (let dock of ['start', 'end']) {
      let rails = layouts.flatMap((layout) => getOwnedLayoutNodes(layout, 'layout-node[drawer-rail][drawer-rail-collapsed]')
        .filter((node) => (node.dataset?.drawerDock || '') === dock && !node.hasAttribute('drawer-open')));
      let seen = new Set();
      let unique = [];
      for (let node of rails) {
        let panelId = node.dataset?.drawerPanelId || node.$?.nodeId || '';
        if (panelId && seen.has(`${dock}:${panelId}`)) continue;
        if (panelId) seen.add(`${dock}:${panelId}`);
        unique.push(node);
      }
      unique.forEach((node, index) => {
        setStylePropertyIfChanged(node.style, '--sn-layout-rail-count', String(unique.length));
        setStylePropertyIfChanged(node.style, '--sn-layout-rail-index', String(index));
        setStylePropertyIfChanged(node.style, '--sn-layout-rail-header-justify', 'center');
      });
    }
  }

  _clearNativeRailRegions() {
    for (let node of getOwnedLayoutNodes(this, 'layout-node[drawer-rail-collapsed]')) {
      node.style.removeProperty('--sn-layout-rail-count');
      node.style.removeProperty('--sn-layout-rail-index');
      node.style.removeProperty('--sn-layout-rail-header-justify');
      node.style.removeProperty('inset-inline-end');
    }
  }

  _scheduleDrawerRailPeek(startOpen, endOpen) {
    if (this._drawerRailPeekPlayed || this._drawerRailPeekTimer || this._drawerRailPeekClearTimer) return;
    if (startOpen || endOpen || this._isFullscreenActive()) return;
    let nodes = getOwnedLayoutNodes(this, 'layout-node[drawer-rail][drawer-rail-collapsed][data-drawer-dock]');
    if (!nodes.length) return;
    this._drawerRailPeekPlayed = true;
    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) {
      return;
    }
    this._drawerRailPeekTimer = setTimeout(() => {
      this._drawerRailPeekTimer = 0;
      this._runDrawerRailPeek();
    }, 220);
  }

  _runDrawerRailPeek() {
    if (!this.hasAttribute('drawer-mode-active') || this.$.drawerStartOpen || this.$.drawerEndOpen) return;
    let nodes = getOwnedLayoutNodes(this, 'layout-node[drawer-rail][drawer-rail-collapsed][data-drawer-dock]');
    if (!nodes.length) return;
    for (let node of nodes) {
      let dock = node.dataset.drawerDock;
      let distance = dock === 'start'
        ? 'var(--sn-layout-drawer-rail-peek-distance, 10px)'
        : 'calc(var(--sn-layout-drawer-rail-peek-distance, 10px) * -1)';
      node.setAttribute('drawer-rail-peeking', '');
      setImportantStylePropertyIfChanged(node.style, 'transform', drawerTranslateTransform(distance));
    }
    this._drawerRailPeekClearTimer = setTimeout(() => {
      this._drawerRailPeekClearTimer = 0;
      this._clearDrawerRailPeek();
    }, 360);
  }

  _clearDrawerRailPeek() {
    if (this._drawerRailPeekTimer) {
      clearTimeout(this._drawerRailPeekTimer);
      this._drawerRailPeekTimer = 0;
    }
    if (this._drawerRailPeekClearTimer) {
      clearTimeout(this._drawerRailPeekClearTimer);
      this._drawerRailPeekClearTimer = 0;
    }
    for (let node of getOwnedLayoutNodes(this, 'layout-node[drawer-rail-peeking]')) {
      node.removeAttribute('drawer-rail-peeking');
      if (!node.hasAttribute('drawer-rail-collapsed')) continue;
      let dock = node.dataset.drawerDock;
      let closedTranslate = this._getDrawerClosedTranslateForNode(node, dock);
      setImportantStylePropertyIfChanged(node.style, 'transform', drawerTranslateTransform(closedTranslate));
    }
  }

  _setDrawerNodeExpanded(node, expanded) {
    toggleAttributeIfChanged(node, 'drawer-expanded', expanded);
    if (!expanded) {
      this._restoreDrawerNodeCollapseState(node);
      return;
    }
    if (node.$) {
      node.$.isCollapsed = false;
      node.$.collapseIcon = node._getCollapseIcon?.() || node.$.collapseIcon;
    }
    node.removeAttribute('collapsed');
    node.removeAttribute('auto-collapsed');
    node.removeAttribute('collapse-dir');
    if (node.ref?.panelContent) {
      node.ref.panelContent.hidden = false;
    }
    node._syncCollapsePresentation?.();
  }

  _setDrawerNodeRail(node, dock) {
    node.removeAttribute('drawer-expanded');
    node.setAttribute('drawer-rail-collapsed', '');
    node.setAttribute('collapse-dir', 'horizontal');
    if (node.$) {
      node.$.collapseDirection = 'horizontal';
      node.$.collapseSlot = dock === 'end' ? 'second' : 'first';
      node.$.isCollapsed = true;
      node.$.collapseIcon = node._getCollapseIcon?.() || node.$.collapseIcon;
    }
    if (node.ref?.panelContent) {
      node.ref.panelContent.hidden = true;
    }
    node._syncCollapsePresentation?.();
  }

  _restoreDrawerNodeCollapseState(node) {
    let nodeData = node.$?.nodeData;
    if (!nodeData || nodeData.type !== 'panel') return;
    let collapsed = Boolean(nodeData.collapsed);
    if (node.$) {
      node.$.isCollapsed = collapsed;
    }
    toggleAttributeIfChanged(node, 'collapsed', collapsed);
    toggleAttributeIfChanged(node, 'auto-collapsed', Boolean(nodeData.autoCollapsed));
    if (node.ref?.panelContent) {
      node.ref.panelContent.hidden = collapsed;
    }
    node._syncCollapsePresentation?.();
  }

  _resolveDrawerPanelId(dock, ids = []) {
    let prop = dock === 'start' ? 'drawerStartPanelId' : 'drawerEndPanelId';
    let current = this.$[prop] || '';
    if (!ids.includes(current)) {
      current = ids[0] || '';
      this.$[prop] = current;
    }
    return current;
  }

  _setActiveDrawerPanelId(dock, panelId) {
    if (!panelId) return;
    if (dock === 'start') {
      this.$.drawerStartPanelId = panelId;
    } else if (dock === 'end') {
      this.$.drawerEndPanelId = panelId;
    }
  }

  _getActiveDrawerPanelId(dock) {
    return dock === 'start' ? this.$.drawerStartPanelId : this.$.drawerEndPanelId;
  }

  openDrawer(dock, panelId = '') {
    // Remember the opener: the first opening after a fully closed state
    // always records the current focus (the previous target was cleared on
    // close, so a stale opener is never kept across independent openings).
    // Re-opening from inside the drawer must not overwrite it (shadow-aware
    // containment check — focus inside a shadow subtree still counts as "in").
    // Record the DEEPEST open-shadow focused element as the opener: with a
    // shadowed trigger, document.activeElement is the non-focusable host and
    // focusing it later would be a silent no-op. Closed shadow roots are
    // opaque from outside — descent stops at their host (platform boundary).
    let active = getDeepActiveElement(this.ownerDocument?.activeElement || null);
    if (!this._drawerFocusReturnTarget) {
      this._drawerFocusReturnTarget = active || null;
    } else if (active && !this._isDrawerFocusWithin(active)) {
      this._drawerFocusReturnTarget = active;
    }
    this._setDrawerOpen(dock, true, panelId);
  }

  closeDrawer(dock = 'all') {
    // Route every programmatic close through the same funnel as gesture commits
    // so flags, drag visuals, and the projection cannot drift apart.
    if (dock === 'start' || dock === 'all') this._setDrawerOpen('start', false);
    if (dock === 'end' || dock === 'all') this._setDrawerOpen('end', false);
  }

  toggleDrawer(dock, panelId = '') {
    let activePanelId = this._getActiveDrawerPanelId(dock);
    let nextPanelId = panelId || activePanelId;
    let sameOpenPanel = this._isDrawerOpen(dock) && (!panelId || panelId === activePanelId);
    this._setDrawerOpen(dock, !sameOpenPanel, nextPanelId);
  }

  _setDrawerOpen(dock, open, panelId = '') {
    this._clearDrawerRailPeek();
    if (dock === 'start') {
      if (panelId) this.$.drawerStartPanelId = panelId;
      this.$.drawerStartOpen = Boolean(open);
      if (open) this.$.drawerEndOpen = false;
    } else if (dock === 'end') {
      if (panelId) this.$.drawerEndPanelId = panelId;
      this.$.drawerEndOpen = Boolean(open);
      if (open) this.$.drawerStartOpen = false;
    }
    this._clearDrawerDrag('all');
    this._resyncDrawerProjection();
    let openDock = this.$.drawerStartOpen ? 'start' : this.$.drawerEndOpen ? 'end' : '';
    if (openDock) {
      this._drawerActivityStamp = ++drawerActivitySeq;
      this._applyDrawerModal(openDock);
    } else {
      this._clearDrawerModal();
      this._restoreDrawerFocusToOpener();
    }
    if (open) this._closeVisiblePeerDrawers();
  }

  // Modal semantics for the backdrop drawer: while a drawer is open it is a
  // modal dialog surface — background layout-nodes become inert, Tab cycles
  // inside the drawer, and focus moves into the drawer on open (unless it is
  // already there). On close everything is reverted and the shared focus
  // return runs.
  _applyDrawerModal(dock) {
    let drawerNode = this._getDrawerNode(dock, this._getActiveDrawerPanelId(dock));
    if (!drawerNode) return;
    // A panel switch inside an open dock moves the modal to the new surface:
    // release the previous one first so no stale role/inert survives.
    if (this._drawerModalNode && this._drawerModalNode !== drawerNode) this._clearDrawerModal();
    if (this._drawerModalNode === drawerNode) return;
    this._drawerModalNode = drawerNode;
    // Remember what the host owned before we overwrote it. The modal contract
    // is ours; the values underneath are the product's, and a close must put
    // them back exactly as they were instead of stripping them.
    this._drawerModalOwned = {
      node: drawerNode,
      role: drawerNode.getAttribute('role'),
      ariaModal: drawerNode.getAttribute('aria-modal'),
      tabindex: drawerNode.getAttribute('tabindex'),
    };
    drawerNode.setAttribute('role', 'dialog');
    drawerNode.setAttribute('aria-modal', 'true');
    drawerNode.setAttribute('tabindex', '-1');
    this._drawerModalInerted = [];
    for (let node of this.querySelectorAll('layout-node')) {
      if (node === drawerNode || node.contains?.(drawerNode) || drawerNode.contains?.(node)) continue;
      if (!node.hasAttribute('inert')) {
        node.setAttribute('inert', '');
        this._drawerModalInerted.push(node);
      }
    }
    this._moveFocusIntoDrawer(drawerNode);
  }

  // Focus ownership belongs to the OPENING PANEL, not to the whole layout: the
  // modal is this surface, so focus left anywhere else — background chrome, the
  // other dock, another surface — is moved into it, landing on the first
  // reachable control or on the dialog surface itself.
  _moveFocusIntoDrawer(drawerNode) {
    let doc = this.ownerDocument;
    let active = getDeepActiveElement(doc?.activeElement || null);
    if (active && active !== doc?.body && deepContains(drawerNode, active)) return;
    let target = this._collectDrawerFocusables(drawerNode)[0] || drawerNode;
    try { target?.focus?.(); } catch {}
  }

  _clearDrawerModal() {
    let owned = this._drawerModalOwned;
    if (owned?.node) {
      // Restore only what still holds OUR value: if the host changed the
      // attribute while the drawer was open, that value now belongs to the
      // host and must survive the close.
      for (let [name, previous, applied] of [
        ['role', owned.role, 'dialog'],
        ['aria-modal', owned.ariaModal, 'true'],
        ['tabindex', owned.tabindex, '-1'],
      ]) {
        if (owned.node.getAttribute(name) !== applied) continue;
        if (previous === null) owned.node.removeAttribute(name);
        else owned.node.setAttribute(name, previous);
      }
    }
    this._drawerModalOwned = null;
    this._drawerModalNode = null;
    if (this._drawerModalInerted) {
      // Only nodes this layout made inert are touched; a node that already
      // carried `inert` (host-owned) was never recorded here.
      for (let node of this._drawerModalInerted) node.removeAttribute('inert');
      this._drawerModalInerted = null;
    }
  }

  _onDrawerKeydownTrap(e) {
    let drawerNode = this._drawerModalNode;
    if (!drawerNode || e.key !== 'Tab') return;
    let focusables = this._collectDrawerFocusables(drawerNode);
    if (!focusables.length) {
      e.preventDefault();
      return;
    }
    let deep = drawerNode.ownerDocument?.activeElement;
    while (deep?.shadowRoot?.activeElement && deep.shadowRoot.activeElement !== deep) {
      deep = deep.shadowRoot.activeElement;
    }
    let index = focusables.indexOf(deep);
    if (index === -1) {
      // Focus is not on a focusable inside the drawer; if it is within the
      // drawer at all (e.g. the drawer surface itself), start the cycle.
      if (deep && deepContains(drawerNode, deep)) {
        e.preventDefault();
        try { focusables[e.shiftKey ? focusables.length - 1 : 0].focus?.(); } catch {}
      }
      return;
    }
    e.preventDefault();
    let nextIndex = e.shiftKey
      ? (index - 1 + focusables.length) % focusables.length
      : (index + 1) % focusables.length;
    try { focusables[nextIndex].focus?.(); } catch {}
  }

  // The drawer uses the library's shared focusable collector, so nested open
  // shadow roots and their slotted content take part in the cycle, in composed
  // tab order, with disabled/hidden/inert candidates excluded.
  _collectDrawerFocusables(drawerNode) {
    return getFocusableElements(drawerNode);
  }

  // True when `node` is this layout or lives in its subtree, looking through
  // shadow boundaries (a node inside our shadow root is reached via the host
  // chain even though `contains` stops at shadow edges).
  _isDrawerFocusWithin(node) {
    while (node) {
      if (node === this || this.contains?.(node)) return true;
      let root = node.getRootNode?.();
      node = root && root.host ? root.host : null;
    }
    return false;
  }

  // Closing the last open drawer hands focus back to the recorded opener —
  // regardless of the close path (Escape, backdrop, button, or swipe) — but
  // only if focus still sits inside this layout. Focus that already moved
  // elsewhere (a dialog, another surface) is never hijacked. A disconnected
  // opener is dropped silently. The record is always cleared, so independent
  // openings never share a stale return target.
  _restoreDrawerFocusToOpener() {
    let returnTo = this._drawerFocusReturnTarget;
    this._drawerFocusReturnTarget = null;
    if (!returnTo) return;
    let documentRef = this.ownerDocument;
    let active = documentRef?.activeElement;
    if (active && active !== documentRef?.body && !this._isDrawerFocusWithin(active)) return;
    if (returnTo.isConnected && typeof returnTo.focus === 'function') {
      try { returnTo.focus(); } catch {}
    }
  }

  // Mobile side-panel surfaces are one system across nested panel-layouts:
  // the outer dock and any nested portfolio layout each own their own drawer
  // flags, but on screen only one side panel may be open. When this layout
  // opens a drawer, every other visible layout still in drawer mode closes
  // its own, so competing drawers never stack on the shared viewport edge.
  _closeVisiblePeerDrawers() {
    let peers = Array.from(new Set([...NATIVE_RAIL_LAYOUTS]));
    let host = this.getRootNode?.().host;
    while (host) {
      if (host.tagName === 'PANEL-LAYOUT') peers.push(host);
      host = host.getRootNode?.().host;
    }
    for (let peer of peers) {
      if (peer === this || !peer.isConnected) continue;
      if (typeof peer._isDrawerOpen !== 'function') continue;
      if (!peer.hasAttribute?.('drawer-mode-active')) continue;
      if (!isVisibleLayoutPeer(peer)) continue;
      if (peer._isDrawerOpen('start')) peer._setDrawerOpen('start', false);
      if (peer._isDrawerOpen('end')) peer._setDrawerOpen('end', false);
    }
  }

  _isDrawerOpen(dock) {
    return dock === 'start' ? Boolean(this.$.drawerStartOpen) : Boolean(this.$.drawerEndOpen);
  }

  _ownsDrawerGesture(e) {
    let path = e.composedPath?.() || [];
    let owner = path.find((node) => node?.tagName === 'PANEL-LAYOUT'
      && node.hasAttribute?.('drawer-mode-active'));
    if (!owner) owner = e.target?.closest?.('panel-layout[drawer-mode-active]');
    return !owner || owner === this;
  }

  _resyncDrawerProjection() {
    if (!this._lastResponsiveState || !this._lastDrawerBehavior || !this.$.layoutTree) return;
    this._syncDrawerProjection(this._lastResponsiveState, this._lastDrawerBehavior, this.$.layoutTree);
  }

  _onDrawerDockPointerDown(e) {
    if (!this.hasAttribute('drawer-mode-active')) return;
    if (e.button !== undefined && e.button !== 0) return;
    let target = this._getDrawerGestureTarget(e);
    let dock = target?.dataset?.drawerDock;
    if (dock !== 'start' && dock !== 'end') return;
    let panelId = target?.dataset?.drawerPanelId || this._getActiveDrawerPanelId(dock);
    let activePanelId = this._getActiveDrawerPanelId(dock);
    let startOpen = this._isDrawerOpen(dock) && (!panelId || panelId === activePanelId);
    let drawerNode = this._getDrawerNode(dock, panelId);
    let width = drawerNode?.getBoundingClientRect?.().width || this._getFallbackDrawerWidth();
    if (target?.dataset?.swipeControl === 'rail') {
      width = this._getFallbackDrawerWidth();
    }
    if (width <= 0) width = this._getFallbackDrawerWidth();
    this._drawerGesture = {
      pointerId: e.pointerId,
      dock,
      panelId,
      startX: e.clientX,
      width,
      viewportWidth: this._getDrawerViewportWidth(),
      startOpen,
      prepared: false,
      moved: false,
      target,
    };
    this._setDrawerGestureDragging(this._drawerGesture);
    target?.setPointerCapture?.(e.pointerId);
    e.preventDefault();
  }

  // The inline size the viewport had for this gesture. The drawer node's own
  // box cannot be used for this: while an opening drag runs, the node tracks
  // the finger and its width changes as a result of the gesture, which is not
  // a geometry change at all.
  _getDrawerViewportWidth() {
    if (typeof window !== 'undefined' && window.innerWidth) return window.innerWidth;
    return this.clientWidth || 0;
  }

  _onDrawerRailPointerDown(e) {
    if (!this.hasAttribute('drawer-mode-active')) return;
    if (e.button !== undefined && e.button !== 0) return;
    if (!this._ownsDrawerGesture(e)) return;
    this._clearDrawerRailPeek();
    let target = e.target?.closest?.('layout-node[drawer-rail][drawer-rail-collapsed][data-drawer-dock]');
    if (target && this.contains(target)) {
      let dock = target.dataset.drawerDock;
      let openDock = this.$.drawerStartOpen ? 'start' : this.$.drawerEndOpen ? 'end' : '';
      if (openDock && openDock !== dock) {
        this._ignoreNextRailCollapseToggle = target.dataset.drawerPanelId || '';
        this.closeDrawer(openDock);
        e.preventDefault();
        return;
      }
      this._onDrawerDockPointerDown(e);
      if (this._drawerGesture) {
        this._drawerGesture.source = 'rail';
      }
      return;
    }
    this._onDrawerContentPointerDown(e);
    if (!this._drawerGesture) {
      this._onDrawerPrimaryPointerDown(e);
    }
  }

  _onDrawerContentPointerDown(e) {
    if (this._isDrawerContentSwipeBlocked(e.target)) return;
    let target = e.target?.closest?.('layout-node[drawer-open][drawer-expanded][data-drawer-dock]');
    if (!target || !this.contains(target)) return;
    if (target.dataset.swipeControl !== 'rail') return;
    let dock = target.dataset.drawerDock;
    if (dock !== 'start' && dock !== 'end') return;
    let panelId = target.dataset.drawerPanelId || this._getActiveDrawerPanelId(dock);
    let width = target.getBoundingClientRect?.().width || this._getFallbackDrawerWidth();
    if (width <= 0) width = this._getFallbackDrawerWidth();
    this._drawerGesture = {
      pointerId: e.pointerId,
      dock,
      panelId,
      startX: e.clientX,
      startY: e.clientY,
      width,
      viewportWidth: this._getDrawerViewportWidth(),
      startOpen: true,
      prepared: false,
      moved: false,
      pending: true,
      target,
      source: 'content',
    };
    // No pointer capture while the gesture is only pending. Capturing here
    // retargets the compatibility mouse events, so the browser refuses to
    // synthesise a click and a plain tap on a row reached nothing at all —
    // the row was visible, hittable, and inert. Capture happens when the
    // gesture activates, which is where a swipe needs to own the pointer.
  }

  _isDrawerContentSwipeBlocked(target) {
    // Tree rows are intentionally NOT blocked: a horizontal drag starting on a
    // row must still drive the drawer (the click gate swallows the trailing
    // synthetic click); only a genuine tap selects the row.
    return Boolean(target?.closest?.(
      'button, a, input, textarea, select, [contenteditable="true"], .split-resizer, canvas, node-canvas, canvas-graph'
    ));
  }

  _onDrawerPrimaryPointerDown(e) {
    if (this.$.drawerStartOpen || this.$.drawerEndOpen) return;
    if (this._isDrawerContentSwipeBlocked(e.target)) return;
    let target = e.target?.closest?.('layout-node[drawer-primary]');
    if (!target || !this.contains(target)) return;
    this._drawerGesture = {
      pointerId: e.pointerId,
      dock: '',
      panelId: '',
      startX: e.clientX,
      startY: e.clientY,
      width: this._getFallbackDrawerWidth(),
      viewportWidth: this._getDrawerViewportWidth(),
      startOpen: false,
      prepared: false,
      moved: false,
      pending: true,
      target,
      source: 'primary',
    };
    this._captureDrawerGesturePointer(this._drawerGesture);
  }

  _onDrawerRailHover(e) {
    if (!this.hasAttribute('drawer-mode-active')) return;
    if (e.pointerType && e.pointerType !== 'mouse') return;
    if (!this._ownsDrawerGesture(e)) return;
    let target = e.target?.closest?.('layout-node[drawer-rail][drawer-rail-collapsed][drawer-hover-open][data-drawer-dock]');
    if (!target || !this.contains(target)) return;
    let dock = target.dataset.drawerDock;
    let panelId = target.dataset.drawerPanelId || '';
    if (dock !== 'start' && dock !== 'end') return;
    this.openDrawer(dock, panelId);
  }

  _getDrawerGestureTarget(e) {
    let currentTarget = e.currentTarget;
    if (currentTarget?.dataset?.drawerDock) return currentTarget;
    return e.target?.closest?.('[data-drawer-dock]');
  }

  _onDrawerPointerMove(e) {
    let gesture = this._drawerGesture;
    if (!gesture || e.pointerId !== gesture.pointerId) return;
    let delta = e.clientX - gesture.startX;
    if (gesture.pending && !this._activatePendingDrawerGesture(gesture, e, delta)) return;
    if (Math.abs(delta) > 4) gesture.moved = true;
    this._recordDrawerGestureSample(gesture, e.clientX);
    if (gesture.moved && !gesture.prepared) {
      this._setActiveDrawerPanelId(gesture.dock, gesture.panelId);
      this._prepareDrawerPanelForGesture(gesture.dock, gesture.panelId);
      gesture.prepared = true;
    }
    let progress = this._getDrawerGestureProgress(gesture, delta);
    this._applyDrawerProgress(gesture.dock, progress, gesture.width, gesture.panelId);
    e.preventDefault();
  }


  // Called by the per-document Escape coordinator after this layout was
  // elected the owner of the keypress (see electDrawerEscapeOwner). This
  // layout closes exactly its own open drawer; focus is returned by the
  // shared close path (_restoreDrawerFocusToOpener).
  _consumeDrawerEscape(e) {
    const dock = this.$.drawerStartOpen ? 'start' : this.$.drawerEndOpen ? 'end' : '';
    if (!dock) return;
    e.preventDefault();
    e.stopPropagation();
    // Legacy settle marker: any out-of-band listener from an older copy of
    // this module on the same document still sees the event as handled.
    e.__snLayoutDrawerSettled = true;
    this.closeDrawer(dock);
  }

  _onDrawerPointerUp(e) {
    let gesture = this._drawerGesture;
    if (!gesture || e.pointerId !== gesture.pointerId) return;
    if (gesture.pending) {
      gesture.target?.releasePointerCapture?.(gesture.pointerId);
      this._drawerGesture = null;
      return;
    }
    let delta = e.clientX - gesture.startX;
    // The commit is only meaningful against the geometry the drag started on.
    // A rotation can reach pointerup before the resize event is delivered, so
    // the width is re-checked here instead of trusting event ordering: a
    // changed surface turns this release into a cancel, exactly like
    // pointercancel, and the drawer returns to its pre-gesture state.
    if (this._drawerGestureGeometryChanged(gesture)) {
      this._cancelDrawerGestureOnGeometryChange();
      return;
    }
    let progress = this._getDrawerGestureProgress(gesture, delta);
    let committedDrag = gesture.moved && Math.abs(delta) >= this._getDrawerGestureDragThreshold(gesture);
    // A fast flick commits on direction alone, even below the drag threshold:
    // that is what makes a short, quick swipe feel responsive. Slow drags keep
    // the distance rule, so a half-width pull is still the boundary.
    let flick = this._isDrawerFlick(gesture, delta, e.clientX);
    let open = flick
      ? (gesture.dock === 'start' ? delta > 0 : delta < 0)
      : committedDrag
        ? progress >= 0.5
        : gesture.source === 'rail' ? !gesture.startOpen : progress >= 0.5;
    if (gesture.moved) {
      this._ignoreNextDrawerClick = {
        pointerId: gesture.pointerId,
        panelId: gesture.panelId,
        target: gesture.target,
        gesture: true,
        clientX: e.clientX,
        clientY: e.clientY,
        recordedAt: this._drawerNow(),
        expiresAt: this._drawerNow() + 700,
      };
      e.preventDefault();
    }
    if (gesture.source === 'rail') {
      this._ignoreNextRailCollapseToggle = gesture.panelId;
    }
    gesture.target?.releasePointerCapture?.(gesture.pointerId);
    this._clearDrawerDrag(gesture.dock);
    this._drawerGesture = null;
    this._setDrawerOpen(gesture.dock, open, gesture.panelId);
  }

  _onDrawerPointerCancel(e) {
    let gesture = this._drawerGesture;
    if (!gesture || e.pointerId !== gesture.pointerId) return;
    gesture.target?.releasePointerCapture?.(gesture.pointerId);
    if (!gesture.pending) {
      this._clearDrawerDrag(gesture.dock);
    }
    this._ignoreNextDrawerClick = null;
    this._drawerGesture = null;
    this._setDrawerOpen(gesture.dock, gesture.startOpen, gesture.panelId);
  }

  _activatePendingDrawerGesture(gesture, e, delta) {
    let absX = Math.abs(delta);
    let absY = Math.abs((e.clientY ?? gesture.startY) - gesture.startY);
    if (absX < 16 && absY < 16) return false;
    if (absX < 16 || absX <= absY) {
      gesture.target?.releasePointerCapture?.(gesture.pointerId);
      this._drawerGesture = null;
      return false;
    }
    if (gesture.source === 'primary') {
      let dock = delta > 0 ? 'start' : 'end';
      let panelId = this._getActiveDrawerPanelId(dock);
      let drawerNode = this._getDrawerNode(dock, panelId);
      if (!panelId || !drawerNode) {
        this._drawerGesture = null;
        return false;
      }
      gesture.dock = dock;
      gesture.panelId = panelId;
      gesture.width = drawerNode.getBoundingClientRect?.().width || this._getFallbackDrawerWidth();
      if (gesture.width <= 0) gesture.width = this._getFallbackDrawerWidth();
    }
    gesture.pending = false;
    gesture.moved = true;
    this._setDrawerGestureDragging(gesture);
    this._captureDrawerGesturePointer(gesture);
    return true;
  }

  _captureDrawerGesturePointer(gesture) {
    try {
      gesture?.target?.setPointerCapture?.(gesture.pointerId);
    } catch {
      // Pointer capture can fail for synthetic or already-cancelled pointers.
    }
  }

  _getDrawerGestureProgress(gesture, delta) {
    let width = Math.max(1, gesture.width);
    let raw = gesture.dock === 'start'
      ? (gesture.startOpen ? 1 + delta / width : delta / width)
      : (gesture.startOpen ? 1 - delta / width : -delta / width);
    return Math.max(0, Math.min(1, raw));
  }

  _getDrawerGestureDragThreshold(gesture) {
    if (gesture.source !== 'rail') return 4;
    return Math.min(48, Math.max(16, gesture.width * 0.08));
  }

  // A flick is decided by the speed of the LAST part of the gesture, the way
  // platform drawers behave: a long slow drag that ends with a nudge and a
  // short fast one must not be classified the same. Samples are pruned to a
  // short trailing window, so the velocity is px/ms over that window.
  _recordDrawerGestureSample(gesture, clientX) {
    if (!gesture.samples) gesture.samples = [];
    const now = this._drawerNow();
    gesture.samples.push({ t: now, x: clientX });
    const windowMs = DRAWER_FLICK_VELOCITY_WINDOW_MS;
    while (gesture.samples.length > 2 && now - gesture.samples[0].t > windowMs) {
      gesture.samples.shift();
    }
  }

  _getDrawerFlickVelocity(gesture, clientX) {
    const samples = gesture.samples;
    if (!samples || samples.length < 2) return 0;
    const last = { t: this._drawerNow(), x: clientX ?? samples[samples.length - 1].x };
    // Sample ages shrink with the index, so the FIRST sample inside the
    // window is the oldest one that still describes the current motion.
    let first = samples[samples.length - 1];
    for (let index = 0; index < samples.length; index += 1) {
      if (last.t - samples[index].t <= DRAWER_FLICK_VELOCITY_WINDOW_MS) {
        first = samples[index];
        break;
      }
    }
    const duration = last.t - first.t;
    if (duration <= 0) return 0;
    return (last.x - first.x) / duration;
  }

  // Commit rule for a flick: the finger travels toward the side it opens, for
  // every source. start opens rightwards, end leftwards; the same formula is
  // correct whether the drawer was open or closed, so no startOpen special
  // case can drift out of sync with the progress mapping above.
  _isDrawerFlick(gesture, delta, clientX) {
    if (!gesture.moved) return false;
    return Math.abs(this._getDrawerFlickVelocity(gesture, clientX)) >= DRAWER_FLICK_MIN_VELOCITY;
  }

  _drawerNow() {
    return globalThis.performance?.now?.() || Date.now();
  }

  _onDrawerClickCapture(e) {
    if (!this.hasAttribute('drawer-mode-active')) return;
    let token = this._ignoreNextDrawerClick;
    if (token && token.expiresAt <= this._drawerNow()) {
      this._ignoreNextDrawerClick = null;
      token = null;
    }
    if (token?.gesture) {
      let matchesGestureRelease = Math.abs(e.clientX - token.clientX) <= 1
        && Math.abs(e.clientY - token.clientY) <= 1
        && e.pointerId === token.pointerId
        && this._drawerNow() - token.recordedAt <= 100;
      this._ignoreNextDrawerClick = null;
      if (matchesGestureRelease) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation?.();
        return;
      }
      token = null;
    }
    let target = e.target;
    // Shadow-aware lookup: a click target inside a layout-node shadow root
    // does not reach the node via `closest` — the composed path does.
    let path = typeof e.composedPath === 'function' ? e.composedPath() : null;
    let drawerNode = path?.length
      ? path.find((node) => node?.matches?.('layout-node[mobile-dock="start"], layout-node[mobile-dock="end"]')) || null
      : null;
    if (!drawerNode) {
      drawerNode = target?.closest?.('layout-node[mobile-dock="start"], layout-node[mobile-dock="end"]');
    }
    if (!drawerNode || !this.contains(drawerNode)) return;
    let panelId = drawerNode.dataset.drawerPanelId || '';
    // A real content click must remain usable immediately after opening a
    // drawer. The synthetic click generated by a rail gesture is identified by
    // the matching panel token and, when available, the original gesture target.
    let isContentRow = (node) => node?.matches?.('.sn-tree-row, [role="treeitem"], [data-tree-row]');
    let contentClick = path?.length
      ? path.find(isContentRow) || null
      : target.closest?.('.sn-tree-row, [role="treeitem"], [data-tree-row]');
    // Rail-collapse tokens keep the strict target-containment check; gesture
    // clicks are resolved against their release point before locating a drawer.
    let syntheticClick = token && token.panelId === panelId
      && (!token.target
        || token.target === target
        || token.target.contains?.(target));
    if (syntheticClick && contentClick) return;
    // Only clicks belonging to an in-flight gesture surface are swallowed;
    // a live user tap on a tree row never is.
    let suppress = syntheticClick || drawerNode.hasAttribute('drawer-dragging');
    if (!suppress) return;
    if (!syntheticClick && contentClick) return;
    let onCollapseBtn = path?.length
      ? path.some((node) => node?.matches?.('.collapse-btn'))
      : Boolean(target.closest?.('.collapse-btn'));
    if (onCollapseBtn) return;
    if (syntheticClick) {
      this._ignoreNextDrawerClick = null;
    }
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation?.();
  }

  _prepareDrawerPanelForGesture(dock, panelId) {
    for (let node of getOwnedLayoutNodes(this, `layout-node[mobile-dock="${dock}"]`)) {
      let active = node.$?.nodeId === panelId;
      toggleAttributeIfChanged(node, 'drawer-active-panel', active);
      if (active && node.hasAttribute('drawer-rail')) {
        node.removeAttribute('drawer-rail-collapsed');
        this._setDrawerNodeExpanded(node, true);
      }
      if (!active) {
        node.removeAttribute('drawer-open');
        let closedTranslate = this._getDrawerClosedTranslateForNode(node, dock);
        setStylePropertyIfChanged(node.style, '--sn-layout-drawer-translate', closedTranslate);
        setImportantStylePropertyIfChanged(node.style, 'transform', drawerTranslateTransform(closedTranslate));
      }
    }
  }

  _applyDrawerProgress(dock, progress, width = this._getFallbackDrawerWidth(), panelId = '') {
    let node = this._getDrawerNode(dock, panelId);
    let rail = node?.dataset?.swipeControl === 'rail';
    let translate = dock === 'start'
      ? (progress - 1) * 100
      : (1 - progress) * 100;
    if (node) {
      node.setAttribute('drawer-dragging', '');
      if (rail) {
        let railWidth = this._getDrawerRailWidth();
        let travel = Math.max(0, width - railWidth);
        let translatePx = dock === 'start'
          ? -travel + progress * travel
          : travel - progress * travel;
        setStylePropertyIfChanged(node.style, '--sn-layout-drawer-translate', `${translatePx}px`);
        setImportantStylePropertyIfChanged(node.style, 'transform', drawerTranslateTransform(`${translatePx}px`));
      } else {
        setStylePropertyIfChanged(node.style, '--sn-layout-drawer-translate', `${translate}%`);
        setImportantStylePropertyIfChanged(node.style, 'transform', drawerTranslateTransform(`${translate}%`));
      }
      if (dock === 'start') {
        setStylePropertyIfChanged(node.style, 'inset-inline-start', '0px');
        node.style.removeProperty('inset-inline-end');
      } else {
        setStylePropertyIfChanged(node.style, 'inset-inline-end', '0px');
        node.style.removeProperty('inset-inline-start');
      }
    }
  }

  _setDrawerGestureDragging(gesture) {
    this.setAttribute('drawer-dragging', '');
    gesture?.target?.setAttribute('drawer-dragging', '');
    let dock = gesture?.dock;
    if (dock !== 'start' && dock !== 'end') return;
    this._getDrawerNode(dock, gesture.panelId)?.setAttribute('drawer-dragging', '');
  }

  _clearDrawerDrag(dock) {
    this.removeAttribute('drawer-dragging');
    if (dock === 'all') {
      for (let node of getOwnedLayoutNodes(this, 'layout-node[drawer-dragging]')) {
        node.removeAttribute('drawer-dragging');
      }
      return;
    }
    for (let node of getOwnedLayoutNodes(this, `layout-node[mobile-dock="${dock}"]`)) {
      node.removeAttribute('drawer-dragging');
    }
  }

  _getDrawerNode(dock, panelId = '') {
    if (panelId) {
      for (let node of getOwnedLayoutNodes(this, `layout-node[mobile-dock="${dock}"]`)) {
        if (node.$?.nodeId === panelId) return node;
      }
    }
    let drawerNodes = getOwnedLayoutNodes(this, `layout-node[mobile-dock="${dock}"]`);
    return drawerNodes.find((node) => node.hasAttribute('drawer-active-panel')) || drawerNodes[0] || null;
  }

  _getFallbackDrawerWidth() {
    let rect = this.getBoundingClientRect?.();
    let inlineSize = rect?.width || 360;
    return Math.max(240, Math.min(inlineSize * 0.86, 360));
  }

  _getDrawerRailWidth() {
    return LayoutTree.COLLAPSED_PANEL_INLINE_SIZE || 32;
  }

  _getDrawerClosedTranslate(dock, swipeControl = 'edge', open = false) {
    if (swipeControl === 'rail' && !open) {
      return '0px';
    }
    return dock === 'start' ? '-100%' : '100%';
  }

  _getDrawerClosedTranslateForNode(node, dock) {
    return this._getDrawerClosedTranslate(dock, node?.dataset?.swipeControl || 'edge');
  }

  _getDrawerDockForPanel(panelId) {
    let panel = this._drawerProjection?.panels?.find((item) => item.id === panelId);
    return panel?.dock === 'start' || panel?.dock === 'end' ? panel.dock : '';
  }
  _onPanelTypeMenu(e) {
    if (this.$.panelChrome === false) return;
    let { panelId, currentType, x, y } = e.detail;
    let menu = this.ref.menu;
    if (!menu) return;


    let items = Object.entries(this.$.panelTypes).map(([type, config]) => ({
      type,
      title: config.title || type,
      icon: config.icon || 'dashboard',
    }));

    menu.show(x, y, panelId, currentType, items);
  }
  _onPanelTypeSelect(e) {
    if (this.$.panelChrome === false) return;
    let { panelId, type } = e.detail;


    let tree = this.$.layoutTree;
    if (!tree) return;

    let updateNode = (node) => {
      if (!node) return;
      if (node.id === panelId) {
        node.panelType = type;
        return;
      }
      if (node.first) updateNode(node.first);
      if (node.second) updateNode(node.second);
    };

    updateNode(tree);
    this.$.layoutTree = { ...tree };
    this._saveLayout();
  }
  _onPanelCollapseToggle(e) {
    if (this.$.panelChrome === false) return;
    let { panelId, collapsed } = e.detail;
    let rail = this.closest('panel-layout[mobile-panel-rail-enabled]');
    let entries = rail?._mobilePanelEntries || [];
    let index = entries.findIndex((entry) => entry.layout === this && entry.id === panelId);
    if (index >= 0) {
      e.stopPropagation();
      e.preventDefault?.();
      let neighbor = entries[index > 0 ? index - 1 : index + 1];
      if (neighbor) rail.scrollToPanel(neighbor.id, { layout: neighbor.layout });
      return;
    }
    if (this._ignoreNextRailCollapseToggle === panelId) {
      this._ignoreNextRailCollapseToggle = '';
      e.preventDefault?.();
      return;
    }
    let drawerDock = this.hasAttribute('drawer-mode-active')
      ? this._getDrawerDockForPanel(panelId)
      : '';
    if (drawerDock) {
      if (collapsed) {
        this.closeDrawer(drawerDock);
      } else {
        let rail = e.target?.closest?.('layout-node[drawer-rail], [data-drawer-dock]');
        this._ignoreNextDrawerClick = {
          pointerId: null,
          panelId,
          target: rail && this.contains(rail) ? rail : null,
          expiresAt: this._drawerNow() + 700,
        };
        this.openDrawer(drawerDock, panelId);
      }
      return;
    }
    let tree = this.$.layoutTree;
    if (!tree) return;


    LayoutTree.updateNode(tree, panelId, {
      collapsed,
      autoCollapsed: false,
      manualExpanded: !collapsed,
    });


    this.$.layoutTree = { ...tree };
    this._renderRoot();
    this._saveLayout();


    if (typeof requestAnimationFrame !== 'undefined') {
      requestAnimationFrame(() => {
        let panelNode = this._findPanelNode(panelId);
        if (panelNode) {

          let container = panelNode.parentElement;
          if (
            container?.classList.contains('split-first') ||
            container?.classList.contains('split-second')
          ) {
            let siblingContainer = container.classList.contains('split-first')
              ? container.parentElement?.querySelector('.split-second')
              : container.parentElement?.querySelector('.split-first');


            if (siblingContainer) {
              let siblingPanel = siblingContainer.querySelector('layout-node[node-type="panel"]');
              if (siblingPanel?._updatePanelInfo) {
                siblingPanel._updatePanelInfo();
              }
            }


            if (panelNode._updatePanelInfo) {
              panelNode._updatePanelInfo();
            }
          }
        }
      });
    }
  }

  _onPanelMenuAction(e) {
    if (this.$.panelChrome === false) return;
    let { panelId, actionId } = e.detail || {};
    if (!panelId || !String(actionId || '').startsWith('layout:')) return;

    e.stopPropagation();

    if (actionId === 'layout:split-horizontal') {
      this.#focusNewPanel(() => this.splitPanel(panelId, 'horizontal', 0.5));
    } else if (actionId === 'layout:split-vertical') {
      this.#focusNewPanel(() => this.splitPanel(panelId, 'vertical', 0.5));
    } else if (actionId === 'layout:duplicate') {
      this.#focusNewPanel(() => this.duplicatePanel(panelId, 'horizontal', 0.5));
    } else if (actionId === 'layout:close-ui-panel') {
      let panelNode = this._findPanelNode(panelId);
      let panelType = panelNode?.$?.nodeData?.panelType;
      if (panelType) this.closeUiPanel(panelType);
    } else if (actionId === 'layout:remove-ui-panel') {
      let panelNode = this._findPanelNode(panelId);
      let panelType = panelNode?.$?.nodeData?.panelType;
      if (panelType) this.removeUiPanel(panelType);
    } else if (actionId === 'layout:remove') {
      let panelNode = this._findPanelNode(panelId);
      if (panelNode?.$?.nodeData?.panelState?.removable === true) {
        this.joinPanels(panelId);
      }
    }
  }

  /**
   * Runs a layout change that adds a panel and moves focus into the new panel's menu toggle once it renders, so a
   * keyboard user continues where the panel appeared.
   * @param {() => void} change
   */
  #focusNewPanel(change) {
    let before = new Set(LayoutTree.getAllPanels(this.$.layoutTree).map((panel) => panel.id));
    change();
    let added = LayoutTree.getAllPanels(this.$.layoutTree).find((panel) => !before.has(panel.id));
    if (!added || typeof requestAnimationFrame === 'undefined') return;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      let header = this._findPanelNode(added.id)?.querySelector(':scope > .panel-view > .panel-header');
      let target = [
        header?.querySelector(':scope > .panel-menu-toggle'),
        header?.querySelector(':scope > .type-btn'),
      ].find((element) => element && !element.hidden && element.offsetParent !== null);
      target?.focus();
    }));
  }

  _onPanelClose(e) {
    if (this.$.panelChrome === false) return;
    let panelId = e.detail?.panelId;
    if (!panelId) return;
    e.stopPropagation();
    if (this.$.fullscreenPanelId === panelId) {
      this._onPanelFullscreen({ detail: { panelId } });
    }
    let panelNode = this._findPanelNode(panelId);
    let panelState = panelNode?.$?.nodeData?.panelState || {};
    if (panelState.uiInvoked) {
      let panelType = panelNode?.$?.nodeData?.panelType;
      if (panelType) this._removeUiPanelFromHeaderClose(panelType);
    } else if (panelState.removable === true) {
      this.joinPanels(panelId);
    }
  }
  _onPanelFullscreen(e) {
    if (this.$.panelChrome === false) return;
    let origin = e.target?.closest?.('panel-layout');
    if (origin && origin !== this) return;
    let { panelId } = e.detail;
    let panelNode = this._findPanelNode(panelId);
    if (!panelNode) return;
    e.stopPropagation?.();
    let root = FullscreenComposition.resolveRoot(this);
    if (root) {
      let session = root._fullscreenComposition;
      if (session?.matches(this, panelNode)) {
        session.exit();
      } else {
        session ||= new FullscreenComposition(root);
        if (!session.select(this, panelNode)) session.exit();
      }
      return;
    }

    let allPanels = this._ownedPanelNodes();

    if (this.$.fullscreenPanelId === panelId) {
      this._exitLocalFullscreen();
    } else {

      this.$.fullscreenPanelId = panelId;
      this._syncFullscreenBounds();
      this._clearDrawerProjection();


      allPanels.forEach((p) => {
        if (p === panelNode) {
          p.toggleAttribute('fullscreen', true);
          p.$.isFullscreen = true;
          p.$.fullscreenIcon = 'fullscreen_exit';
          this.#setPanelVisible(p, true);
        } else {
          this.#setPanelVisible(p, false);
        }
      });


      this._updateTabItems(allPanels, panelId);
      this.$.hasFullscreenTabs = true;
    }
  }

  _exitLocalFullscreen() {
    if (!this.$.fullscreenPanelId) return;
    this.$.fullscreenPanelId = null;
    this.$.hasFullscreenTabs = false;
    this.$.tabItems = [];
    this._syncFullscreenBounds();
    for (let panel of this._ownedPanelNodes()) {
      panel.removeAttribute('fullscreen');
      panel.$.isFullscreen = false;
      panel.$.fullscreenIcon = 'fullscreen';
      this.#setPanelVisible(panel, true);
    }
    this._renderRoot();
    this._scheduleResponsiveLayout();
    this.dispatchEvent(new CustomEvent('layout-change', { bubbles: true }));
  }

  _isFullscreenActive() {
    return Boolean(this.$.fullscreenPanelId || this._fullscreenComposition);
  }

  _endCompositionFullscreen() {
    let session = this._fullscreenComposition
      || FullscreenComposition.resolveRoot(this)?._fullscreenComposition;
    session?.exit();
  }

  _syncFullscreenBounds() {
    if (!this._isFullscreenActive()) {
      this.removeAttribute('fullscreen-active');
      this.style.removeProperty('--sn-layout-fullscreen-host-top');
      this.style.removeProperty('--sn-layout-fullscreen-host-right');
      this.style.removeProperty('--sn-layout-fullscreen-host-bottom');
      this.style.removeProperty('--sn-layout-fullscreen-host-left');
      return;
    }
    setAttributeIfChanged(this, 'fullscreen-active', 'true');
    setStylePropertyIfChanged(this.style, '--sn-layout-fullscreen-host-top', '0px');
    setStylePropertyIfChanged(this.style, '--sn-layout-fullscreen-host-left', '0px');
    setStylePropertyIfChanged(this.style, '--sn-layout-fullscreen-host-right', '0px');
    setStylePropertyIfChanged(this.style, '--sn-layout-fullscreen-host-bottom', '0px');
  }
  _updateTabItems(allPanels, activePanelId) {
    let panels = allPanels || this._ownedPanelNodes();
    let activeId = activePanelId || this.$.fullscreenPanelId;

    this.$.tabItems = Array.from(panels).map((p) => {
      let nodeData = p.$.nodeData;
      let panelType = nodeData?.panelType || 'panel';
      let typeConfig = this.$.panelTypes[panelType] || {};

      return {
        panelId: p.$.nodeId,
        icon: typeConfig.icon || 'dashboard',
        title: typeConfig.title || panelType,
        isActive: p.$.nodeId === activeId,
      };
    });
  }
  _switchFullscreenPanel(panelId) {
    if (this._fullscreenComposition) {
      this._fullscreenComposition.selectTab(panelId);
      return;
    }
    let allPanels = this._ownedPanelNodes();
    let newPanel = this._findPanelNode(panelId);
    if (!newPanel) return;

    this.$.fullscreenPanelId = panelId;
    this._syncFullscreenBounds();
    this._clearDrawerProjection();

    allPanels.forEach((p) => {
      if (p.$.nodeId === panelId) {
        p.toggleAttribute('fullscreen', true);
        p.$.isFullscreen = true;
        p.$.fullscreenIcon = 'fullscreen_exit';
        this.#setPanelVisible(p, true);
      } else {
        p.removeAttribute('fullscreen');
        p.$.isFullscreen = false;
        p.$.fullscreenIcon = 'fullscreen';
        this.#setPanelVisible(p, false);
      }
    });


    this._updateTabItems(allPanels, panelId);
  }
  _ownedPanelNodes() {
    // Ownership check: nested panel-layouts manage their own nodes. Their
    // panels must not appear in this layout's fullscreen tab bar and must not
    // be toggled by this layout's fullscreen transitions.
    return Array.from(this.querySelectorAll('layout-node[node-type="panel"]'))
      .filter((p) => p.closest('panel-layout') === this);
  }
  _findPanelNode(panelId) {
    for (const node of this._ownedPanelNodes()) {
      if (node.$.nodeId === panelId) {
        return node;
      }
    }
    return null;
  }

  _findLayoutNode(nodeId) {
    let nodes = this.querySelectorAll('layout-node');
    for (const node of nodes) {
      if (node.$.nodeId === nodeId) {
        return node;
      }
    }
    return null;
  }
  splitPanel(panelId, direction, ratio = 0.5, newPanelType) {
    let newTree = LayoutTree.splitPanel(
      LayoutTree.clone(this.$.layoutTree),
      panelId,
      direction,
      ratio,
      newPanelType
    );

    if (newTree) {
      this.$.layoutTree = newTree;
      this._saveLayout();
    }
  }
  joinPanels(panelToRemove) {
    let newTree = LayoutTree.joinPanels(LayoutTree.clone(this.$.layoutTree), panelToRemove);

    if (newTree) {
      this.$.layoutTree = newTree;
      this._saveLayout();
    }
  }
  duplicatePanel(panelId, direction = 'horizontal', ratio = 0.5) {
    let newTree = LayoutTree.duplicatePanel(
      LayoutTree.clone(this.$.layoutTree),
      panelId,
      direction,
      ratio
    );

    if (newTree) {
      this.$.layoutTree = newTree;
      this._saveLayout();
    }
  }
  openPanel(panelType, options = {}) {
    if (options.uiInvoked) {
      this._captureUiPanelRestoreTree();
    }

    let result = LayoutTree.openPanel(
      LayoutTree.clone(this.$.layoutTree),
      panelType,
      options
    );

    if (!result.panel) return null;
    if (result.root) this.$.layoutTree = result.root;
    this._saveLayout();
    this._scheduleResponsiveLayout();
    this.dispatchEvent(new CustomEvent('layout-ui-panel-open', {
      bubbles: true,
      composed: true,
      detail: {
        panelId: result.panel.id,
        panelType,
        created: result.created,
        source: options.source || '',
        uiInvoked: Boolean(result.panel.panelState?.uiInvoked),
        panelState: result.panel.panelState || {},
      },
    }));
    return result.panel.id;
  }
  closeUiPanel(panelType) {
    let result = LayoutTree.closeUiPanel(LayoutTree.clone(this.$.layoutTree), panelType);
    if (!result.closed) return false;
    this.$.layoutTree = result.root || LayoutTree.createPanel('default');
    this._saveLayout();
    this._scheduleResponsiveLayout();
    this.dispatchEvent(new CustomEvent('layout-ui-panel-close', {
      bubbles: true,
      composed: true,
      detail: {
        panelId: result.panel.id,
        panelType,
        closed: true,
        removed: false,
        restored: false,
        source: result.panel.panelState?.source || '',
      },
    }));
    return true;
  }

  _removeUiPanelFromHeaderClose(panelType) {
    let result = LayoutTree.removeUiPanel(LayoutTree.clone(this.$.layoutTree), panelType, {
      fallbackRoot: this._uiPanelRestoreTree,
    });
    if (!result.removed) return false;

    // Notify close consumers while the panel is still mounted so they can move
    // any host-owned stateful content out before the layout node is removed.
    this.dispatchEvent(new CustomEvent('layout-ui-panel-close', {
      bubbles: true,
      composed: true,
      detail: {
        panelId: result.panel.id,
        panelType,
        closed: true,
        removed: true,
        restored: Boolean(result.restored),
        source: result.panel.panelState?.source || '',
      },
    }));

    this.$.layoutTree = result.root || LayoutTree.createPanel('default');
    this._saveLayout();
    this._scheduleResponsiveLayout();
    this._clearUiPanelRestoreTreeWhenSettled();
    return true;
  }
  removeUiPanel(panelType) {
    let result = LayoutTree.removeUiPanel(LayoutTree.clone(this.$.layoutTree), panelType, {
      fallbackRoot: this._uiPanelRestoreTree,
    });
    if (!result.removed) return false;
    this.$.layoutTree = result.root || LayoutTree.createPanel('default');
    this._saveLayout();
    this._scheduleResponsiveLayout();
    this.dispatchEvent(new CustomEvent('layout-ui-panel-remove', {
      bubbles: true,
      composed: true,
      detail: {
        panelId: result.panel.id,
        panelType,
        closed: false,
        removed: true,
        restored: Boolean(result.restored),
        source: result.panel.panelState?.source || '',
      },
    }));
    this._clearUiPanelRestoreTreeWhenSettled();
    return true;
  }

  _captureUiPanelRestoreTree() {
    if (this._uiPanelRestoreTree || !this.$.layoutTree) return;
    let hasUiPanel = LayoutTree.collectPanels(this.$.layoutTree)
      .some((panel) => panel.panelState?.uiInvoked);
    if (!hasUiPanel) {
      this._uiPanelRestoreTree = LayoutTree.clone(this.$.layoutTree);
    }
  }

  _clearUiPanelRestoreTreeWhenSettled() {
    if (!this._uiPanelRestoreTree || !this.$.layoutTree) return;
    let hasUiPanel = LayoutTree.collectPanels(this.$.layoutTree)
      .some((panel) => panel.panelState?.uiInvoked);
    if (!hasUiPanel) {
      this._uiPanelRestoreTree = null;
    }
  }
  setPanelMenuActions(panelId, actions = []) {
    let panelNode = this._findPanelNode(panelId);
    panelNode?.setPanelMenuActions?.(actions);
  }
  setLayoutBehavior(behavior = {}) {
    this.$.layoutBehavior = LayoutTree.normalizeLayoutBehavior(behavior, this._getAttributeBehavior());
    this._scheduleResponsiveLayout();
  }
  setNodeBehavior(nodeId, behavior = {}) {
    let tree = LayoutTree.clone(this.$.layoutTree);
    let updated = LayoutTree.setNodeBehavior(tree, nodeId, behavior, this._getRootBehavior());
    if (!updated) return false;
    this.$.layoutTree = tree;
    this._saveLayout();
    this._scheduleResponsiveLayout();
    return true;
  }
  getLayout() {
    return LayoutTree.clone(this.$.layoutTree);
  }
  setLayout(layout) {
    this._endCompositionFullscreen();
    let allPanels = this._ownedPanelNodes();
    allPanels.forEach((panelNode) => {
      panelNode.removeAttribute('fullscreen');
      panelNode.$.isFullscreen = false;
      panelNode.$.fullscreenIcon = 'fullscreen';
      this.#setPanelVisible(panelNode, true);
      this.#clearInlineProperties(panelNode, ['left', 'width']);
    });

    if (this.$.fullscreenPanelId) {
      let panelNode = this._findPanelNode(this.$.fullscreenPanelId);
      if (panelNode) {
        panelNode.removeAttribute('fullscreen');
        panelNode.$.isFullscreen = false;
        panelNode.$.fullscreenIcon = 'fullscreen';
        this.#clearInlineProperties(panelNode, ['left', 'width']);
      }
      this.$.fullscreenPanelId = null;
      this.$.hasFullscreenTabs = false;
      this.$.tabItems = [];
    }


    this.querySelectorAll('layout-node[stripe]').forEach((node) => {
      node.removeAttribute('stripe');
      this.#clearInlineProperties(node, ['left', 'top', 'width', 'height']);
    });


    this.querySelectorAll('layout-node[collapsed]').forEach((node) => {
      node.removeAttribute('collapsed');
      node.removeAttribute('collapse-dir');
      node.$.isCollapsed = false;

      node._syncCollapsePresentation?.();
    });


    this.querySelectorAll('[collapsed-child]').forEach((el) => {
      el.removeAttribute('collapsed-child');
      el.removeAttribute('saved-ratio');
      this.#clearInlineProperties(el, ['width', 'height', 'flex']);
    });

    this.$.layoutTree = layout;
    this._uiPanelRestoreTree = null;
    this._saveLayout();
    this._scheduleResponsiveLayout();
  }

  #setPanelVisible(panel, visible) {
    let style = panel.style;
    style.display = visible ? '' : 'none';
  }

  #clearInlineProperties(el, properties) {
    let style = el.style;
    properties.forEach((property) => style.removeProperty(property));
  }
}

Layout.template = template;
Layout.rootStyles = styles;

Layout.reg('panel-layout');
