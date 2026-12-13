import Symbiote, { html } from '@symbiotejs/symbiote';
import css from './ProjectTabs.css.js';
import tpl from './ProjectTabs.tpl.js';
import { translate } from '../../locale/index.js';
import '../../display/Badge/Badge.js';

function emit(el, type, detail = {}) {
  el.dispatchEvent(new CustomEvent(type, { bubbles: true, composed: true, detail }));
}

// Badge kind -> sn-badge variant. A kind not listed renders neutral; a `dot` badge shows no count.
const BADGE_VARIANTS = {
  running: 'neutral',
  decision: 'warning',
  error: 'error',
};
const DOT_BADGE_KINDS = new Set([
  'unseen',
  'dot',
]);

/**
 * Normalize host badges: zero or negative counts are dropped, a dot kind keeps no count.
 * @param {Array<{kind?: string, count?: number, label?: string, variant?: string}>} badges
 * @returns {Array<{kind: string, count: number|null, label: string, variant: string, dot: boolean}>}
 */
export function normalizeTabBadges(badges) {
  if (!Array.isArray(badges)) return [];
  return badges.map((badge) => {
    let kind = String(badge?.kind || '').trim();
    let dot = DOT_BADGE_KINDS.has(kind) || badge?.dot === true;
    let count = badge?.count === undefined || badge?.count === null ? null : Number(badge.count);
    return {
      kind,
      count: Number.isFinite(count) ? count : null,
      label: String(badge?.label || '').trim(),
      variant: String(badge?.variant || BADGE_VARIANTS[kind] || 'neutral'),
      dot,
    };
  }).filter((badge) => (badge.count === null ? badge.dot : badge.count > 0));
}

/**
 * Render host badges into a container: counts as sn-badge, dot kinds as a dot, each named by its label.
 * The container is hidden when no badge is left.
 * @param {HTMLElement} container
 * @param {Array<object>} badges host badges (normalized here)
 */
export function renderTabBadges(container, badges) {
  let nodes = normalizeTabBadges(badges).map((badge) => {
    let node = document.createElement(badge.dot ? 'span' : 'sn-badge');
    node.className = badge.dot ? 'tab-dot' : 'tab-badge';
    if (!badge.dot) {
      node.setAttribute('variant', badge.variant);
      node.textContent = String(badge.count);
    }
    node.setAttribute('data-kind', badge.kind);
    if (badge.label) {
      node.title = badge.label;
      node.setAttribute('aria-label', badge.label);
    }
    return node;
  });
  container.replaceChildren(...nodes);
  container.hidden = nodes.length === 0;
}

/**
 * Pinned tabs first, each group in the host order.
 * @param {object[]} tabs
 */
function pinnedFirst(tabs) {
  return [
    ...tabs.filter((tab) => tab.pinned),
    ...tabs.filter((tab) => !tab.pinned),
  ];
}

/**
 * The tab order after moving `id` to `targetIndex`, kept inside its pinned or unpinned group.
 * @param {Array<{id: string, pinned?: boolean}>} tabs
 * @param {string} id
 * @param {number} targetIndex
 * @returns {string[]|null} the new id order, or null when nothing moves
 */
export function moveTabWithinGroup(tabs, id, targetIndex) {
  let from = tabs.findIndex((tab) => tab.id === id);
  if (from === -1) return null;
  let pinned = Boolean(tabs[from].pinned);
  let groupStart = pinned ? 0 : tabs.filter((tab) => tab.pinned).length;
  let groupEnd = pinned ? tabs.filter((tab) => tab.pinned).length - 1 : tabs.length - 1;
  let to = Math.min(Math.max(targetIndex, groupStart), groupEnd);
  if (to === from) return null;
  let ids = tabs.map((tab) => tab.id);
  ids.splice(from, 1);
  ids.splice(to, 0, id);
  return ids;
}

export class ProjectTabs extends Symbiote {
  init$ = {
    activeId: null,
    homeId: null,
    isHomeActive: true,
    homeSelectedAttr: 'true',
    homeTabIndexAttr: '0',
    homeTabIdAttr: 'home',
    tabs: [],
    homeIcon: 'home',
    homeLabel: translate('tabs.home'),
    addTitle: translate('tabs.openProject'),
    listTitle: translate('tabs.list'),
    hideAdd: false,
    hideList: true,
    onHomeClick: () => emit(this, 'project-tabs-home'),
    onAddClick: () => emit(this, 'project-tabs-add'),
    onListClick: (event) => emit(this, 'project-tabs-list', { anchor: event.currentTarget }),
  };

  #draggedId = null;
  #revealFrame = null;

  #onKeydown = (e) => {
    const tabs = this.getTabsElements();
    if (tabs.length === 0) return;

    const activeEl = document.activeElement;
    let index = tabs.indexOf(activeEl);
    if (index === -1) {
      const item = activeEl?.closest('project-tab-item');
      index = tabs.indexOf(item);
    }
    if (index === -1) return;

    const currentTab = tabs[index];
    const isItem = currentTab?.tagName === 'PROJECT-TAB-ITEM';
    if (e.altKey && isItem && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
      e.preventDefault();
      let position = this.$.tabs.findIndex((tab) => tab.id === currentTab.$.id);
      this.#reorder(currentTab.$.id, position + (e.key === 'ArrowRight' ? 1 : -1), true);
      return;
    }

    let nextIndex = index;
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      nextIndex = (index + 1) % tabs.length;
      tabs[nextIndex].focus();
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      nextIndex = (index - 1 + tabs.length) % tabs.length;
      tabs[nextIndex].focus();
    } else if (e.key === 'Home') {
      e.preventDefault();
      tabs[0].focus();
    } else if (e.key === 'End') {
      e.preventDefault();
      tabs[tabs.length - 1].focus();
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      if (isItem && currentTab.$.closeable && !currentTab.$.disabled) {
        e.preventDefault();
        emit(currentTab, 'project-tabs-close', { id: currentTab.$.id });
      }
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (currentTab) {
        if (currentTab.classList.contains('tab')) {
          emit(this, 'project-tabs-home');
        } else if (!currentTab.$.disabled) {
          emit(currentTab, 'project-tabs-select', { id: currentTab.$.id });
        }
      }
    }
  };

  // A vertical wheel over an overflowing tab strip scrolls it sideways.
  #onWheel = (e) => {
    let bar = this.ref.bar;
    if (!bar || e.deltaX || !e.deltaY || bar.scrollWidth <= bar.clientWidth) return;
    let before = bar.scrollLeft;
    bar.scrollLeft += e.deltaY;
    if (bar.scrollLeft !== before) e.preventDefault();
  };

  #onDragStart = (e) => {
    let item = e.target.closest?.('project-tab-item');
    if (!item || item.$.disabled) return;
    this.#draggedId = item.$.id;
    e.dataTransfer?.setData('text/plain', item.$.id);
    if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
  };

  #onDragOver = (e) => {
    if (!this.#draggedId) return;
    let item = e.target.closest?.('project-tab-item');
    if (!item) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
  };

  #onDrop = (e) => {
    let id = this.#draggedId;
    this.#draggedId = null;
    let item = e.target.closest?.('project-tab-item');
    if (!id || !item || item.$.id === id) return;
    e.preventDefault();
    let target = this.$.tabs.findIndex((tab) => tab.id === item.$.id);
    this.#reorder(id, target, false);
  };

  #onDragEnd = () => {
    this.#draggedId = null;
  };

  #onContextMenu = (e) => {
    let item = e.target.closest?.('project-tab-item');
    if (!item || item.$.disabled) return;
    e.preventDefault();
    emit(item, 'project-tabs-menu', {
      id: item.$.id,
      pinned: Boolean(item.$.pinned),
      x: e.clientX,
      y: e.clientY,
    });
  };

  #reorder(id, targetIndex, keepFocus) {
    let order = moveTabWithinGroup(this.$.tabs, id, targetIndex);
    if (!order) return;
    let byId = new Map(this.$.tabs.map((tab) => [tab.id, tab]));
    this.$.tabs = order.map((tabId) => byId.get(tabId));
    emit(this, 'project-tabs-reorder', { id, order });
    if (keepFocus) {
      this.#afterRender(() => this.getTabsElements().find((el) => el.$?.id === id)?.focus());
    }
  }

  #afterRender(callback) {
    let raf = globalThis.requestAnimationFrame;
    if (typeof raf === 'function') raf(callback);
    else setTimeout(callback, 0);
  }

  /** Scroll the tab strip so the active tab is fully visible. */
  revealActive() {
    let bar = this.ref.bar;
    let active = this.querySelector('project-tab-item[active]') || (this.$.isHomeActive ? this.querySelector('.tab') : null);
    if (!bar || !active || typeof active.getBoundingClientRect !== 'function') return;
    let barRect = bar.getBoundingClientRect();
    let rect = active.getBoundingClientRect();
    let inset = 16;
    if (rect.left < barRect.left + inset) {
      bar.scrollLeft -= barRect.left + inset - rect.left;
    } else if (rect.right > barRect.right - inset) {
      bar.scrollLeft += rect.right - (barRect.right - inset);
    }
  }

  #scheduleReveal() {
    if (this.#revealFrame) return;
    this.#revealFrame = true;
    this.#afterRender(() => {
      this.#revealFrame = null;
      this.revealActive();
    });
  }

  getTabsElements() {
    const homeTab = this.querySelector('.tab');
    const items = Array.from(this.querySelectorAll('project-tab-item'));
    return [homeTab, ...items].filter(Boolean);
  }

  connectedCallback() {
    super.connectedCallback?.();
    this.addEventListener('keydown', this.#onKeydown);
    this.addEventListener('dragstart', this.#onDragStart);
    this.addEventListener('dragover', this.#onDragOver);
    this.addEventListener('drop', this.#onDrop);
    this.addEventListener('dragend', this.#onDragEnd);
    this.addEventListener('contextmenu', this.#onContextMenu);
  }

  disconnectedCallback() {
    this.removeEventListener('keydown', this.#onKeydown);
    this.removeEventListener('dragstart', this.#onDragStart);
    this.removeEventListener('dragover', this.#onDragOver);
    this.removeEventListener('drop', this.#onDrop);
    this.removeEventListener('dragend', this.#onDragEnd);
    this.removeEventListener('contextmenu', this.#onContextMenu);
    this.ref.bar?.removeEventListener('wheel', this.#onWheel);
    super.disconnectedCallback?.();
  }

  renderCallback() {
    this.$.hideAdd = this.hasAttribute('hide-add');
    this.$.hideList = !this.hasAttribute('show-list');
    this.ref.bar?.addEventListener('wheel', this.#onWheel, { passive: false });
    this.sub('activeId', (id) => {
      this.setAttribute('active-id', id || '');
      this.#scheduleReveal();
    });
    this.sub('isHomeActive', (isHomeActive) => {
      this.$.homeSelectedAttr = isHomeActive ? 'true' : 'false';
      this.$.homeTabIndexAttr = isHomeActive ? '0' : '-1';
    });
    this.sub('homeId', (id) => { this.$.homeTabIdAttr = id || 'home'; });
  }

  /**
   * @param {Array<object>} tabs host tab descriptors: `{id, name, title?, color?, icon?, closeable?, disabled?,
   *   pinned?, badges?: Array<{kind, count?, label}>}`. Pinned tabs come first and cannot be closed.
   * @param {string|null} [activeId]
   * @param {{homeId?: string, homeLabel?: string, homeIcon?: string, addTitle?: string, listTitle?: string}} [options]
   */
  setTabs(tabs = [], activeId = this.$.activeId, options = {}) {
    if (Object.hasOwn(options, 'homeId')) {
      this.$.homeId = options.homeId || null;
    }
    if (Object.hasOwn(options, 'homeLabel')) {
      this.$.homeLabel = options.homeLabel || translate('tabs.home');
    }
    if (Object.hasOwn(options, 'homeIcon')) {
      this.$.homeIcon = options.homeIcon || 'home';
    }
    if (Object.hasOwn(options, 'addTitle')) {
      this.$.addTitle = options.addTitle || translate('tabs.openProject');
    }
    if (Object.hasOwn(options, 'listTitle')) {
      this.$.listTitle = options.listTitle || translate('tabs.list');
    }
    this.$.activeId = activeId || null;
    this.$.isHomeActive = !this.$.activeId || this.$.activeId === this.$.homeId;

    this.$.tabs = pinnedFirst(tabs.map((tab, index) => {
      let name = tab.name || tab.id;
      return {
        ...tab,
        id: tab.id,
        name,
        tooltip: tab.title || name,
        color: tab.color || tab.accent || `var(--sn-tab-accent-${index % 6})`,
        icon: tab.icon || 'folder',
        pinned: Boolean(tab.pinned),
        closeable: tab.closeable === true && !tab.pinned,
        disabled: Boolean(tab.disabled),
        isActive: tab.id === this.$.activeId,
        badges: Array.isArray(tab.badges) ? tab.badges : [],
      };
    }));
    if (#revealFrame in this) this.#scheduleReveal();
  }
}

class ProjectTabItem extends Symbiote {
  init$ = {
    id: '',
    name: '',
    tooltip: '',
    color: '',
    icon: 'folder',
    closeable: true,
    disabled: false,
    pinned: false,
    isActive: false,
    badges: [],
    closeTitle: translate('tabs.close'),
  };

  #onClick = (e) => {
    if (e.target.closest('.tab-close')) {
      e.stopPropagation();
      if (this.$.disabled || !this.$.closeable) return;
      emit(this, 'project-tabs-close', { id: this.$.id });
      return;
    }
    if (this.$.disabled) return;
    emit(this, 'project-tabs-select', { id: this.$.id });
  };

  connectedCallback() {
    super.connectedCallback?.();
    this.addEventListener('click', this.#onClick);
  }

  disconnectedCallback() {
    this.removeEventListener('click', this.#onClick);
    super.disconnectedCallback?.();
  }

  renderCallback() {
    this.setAttribute('role', 'tab');
    this.setAttribute('draggable', 'true');
    this.sub('id', (id) => {
      if (id) this.setAttribute('data-tab-id', id);
      else this.removeAttribute('data-tab-id');
    });
    this.sub('tooltip', (tooltip) => {
      if (tooltip) this.setAttribute('title', tooltip);
      else this.removeAttribute('title');
    });
    this.sub('color', (color) => {
      if (color) this.style.setProperty('--tab-accent', color);
      else this.style.removeProperty('--tab-accent');
    });
    this.sub('pinned', (value) => this.toggleAttribute('pinned', Boolean(value)));
    this.sub('badges', (badges) => renderTabBadges(this.ref.badges, badges));
    this.sub('isActive', (value) => {
      this.toggleAttribute('active', value);
      this.setAttribute('aria-selected', value ? 'true' : 'false');
      const tabIdx = (value && !this.$.disabled) ? 0 : -1;
      this.setAttribute('tabindex', String(tabIdx));
      this.tabIndex = tabIdx;
    });
    this.sub('disabled', (value) => {
      this.toggleAttribute('disabled', value);
      this.setAttribute('aria-disabled', value ? 'true' : 'false');
      this.setAttribute('draggable', value ? 'false' : 'true');
      if (value) {
        this.setAttribute('tabindex', '-1');
        this.tabIndex = -1;
      }
    });
  }
}

ProjectTabItem.template = html`
  <span class="tab-lead">
    <span class="material-symbols-outlined" ${{ textContent: 'icon' }}></span>
    <button class="tab-close" ${{ title: 'closeTitle', '@aria-label': 'closeTitle', '@hidden': '!closeable' }}>×</button>
  </span>
  <span class="tab-name" ${{ textContent: 'name' }}></span>
  <span class="tab-badges" ref="badges" hidden></span>
`;

ProjectTabItem.reg('project-tab-item');

ProjectTabs.template = tpl;
ProjectTabs.rootStyles = css;
ProjectTabs.reg('project-tabs');

export default ProjectTabs;
