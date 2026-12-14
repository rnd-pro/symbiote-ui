/**
 * LayoutSidebar — collapsible workspace navigation with edit mode
 *
 * Normal mode: shows only visible sections
 * Edit mode: shows all sections with eye toggles and drag handles
 *
 * @module symbiote-ui/layout/LayoutSidebar
 */
import Symbiote from '@symbiotejs/symbiote';
import { ensureMaterialSymbols } from '../../icons/MaterialSymbols.js';
import { sidebarTemplate } from './LayoutSidebar.tpl.js';
import { sidebarStyles } from './LayoutSidebar.css.js';
import { sidebarControlStyles } from './sidebar-controls.css.js';
import './SidebarSection.js';

const STORAGE_KEY_COLLAPSED = 'sn-sidebar-collapsed';
const STORAGE_KEY_CONFIG = 'sn-sidebar-config';
const STORAGE_KEY_WIDTH = 'sn-sidebar-width';
const SIDEBAR_ICONS = ['chevron_left', 'expand_more', 'restart_alt', 'tune'];
const SECTION_LISTS = ['sections', 'pinnedSections'];
const FOCUS_STEPS = {
  ArrowDown: (index) => index + 1,
  ArrowUp: (index) => index - 1,
  Home: () => 0,
  End: (index, count) => count - 1,
};

// Host label templates name the item through {label}, for example "Show {label}".
function itemLabel(template, label) {
  return String(template || '').replaceAll('{label}', label || '');
}

export class LayoutSidebar extends Symbiote {
  static isoMode = true;

  /**
   * When true (default), sidebar subscribes to ROUTER/panel PubSub
   * to auto-highlight active section. Set to false for multi-workspace
   * scenarios where the host manages active section programmatically.
   * @type {boolean}
   */
  routerSync = true;

  init$ = {
    '@disabled': false,
    '@sidebar-disabled': false,
    '@storage-key': '',
    '@heading': '',
    '@pinned-label': '',
    '@edit-label': '',
    '@reset-label': '',
    '@toggle-label': '',
    '@visibility-label': '',
    '@close-panel-label': '',
    activeSection: '',
    collapsed: false,
    editMode: false,
    editPressed: 'false',
    expandedState: 'true',
    sections: [],
    pinnedSections: [],
    hasPinned: false,
    pinnedCollapsed: false,

    onToggle: () => {
      if (this.#isDisabled()) return;
      this.$.collapsed = !this.$.collapsed;
    },

    onToggleEditMode: () => {
      if (this.#isDisabled()) return;
      this.$.editMode = !this.$.editMode;
    },

    onTogglePinned: () => {
      if (this.#isDisabled()) return;
      this.$.pinnedCollapsed = !this.$.pinnedCollapsed;
      this.dispatchEvent(new CustomEvent('sidebar-pinned-toggle', {
        bubbles: true,
        composed: true,
        detail: {
          collapsed: this.$.pinnedCollapsed,
        },
      }));
    },

    onResetAllLayouts: () => {
      this.resetConfig();
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(this.#storageKey('width'));
      }
      this.#clearSidebarWidth();
      this.dispatchEvent(new CustomEvent('layout-sidebar-reset', {
        bubbles: true,
        composed: true,
        detail: {
          resetConfig: true,
          resetWidth: true,
        },
      }));
    },
  };

  /** @type {Record<string, Array<{id: string, icon: string, label: string, visible?: boolean}>>} */
  /** @type {{ remove(): void } | null} */
  #routerPanelSub = null;

  #sourceItems = {
    sections: [],
    pinnedSections: [],
  };

  renderCallback() {
    ensureMaterialSymbols(SIDEBAR_ICONS);
    this.#syncDisabled();

    this.sub('@disabled', () => this.#syncDisabled());
    this.sub('@sidebar-disabled', () => this.#syncDisabled());

    this.sub('collapsed', (val) => {
      this.toggleAttribute('collapsed', val);
      this.$.expandedState = String(!val);
    });
    this.sub('editMode', (val) => {
      this.toggleAttribute('edit-mode', val);
      this.$.editPressed = String(val);
    });
    this.sub('@visibility-label', () => this.#mapSections((s) => this.#withItemLabels(s)));
    this.sub('@close-panel-label', () => this.#mapSections((s) => this.#withItemLabels(s)));
    this.sub('pinnedCollapsed', (val) => {
      this.toggleAttribute('pinned-collapsed', val);
      this.ref.pinnedToggle?.setAttribute('aria-expanded', String(!val));
    });
    this.addEventListener('keydown', (event) => this.#moveFocus(event));


    if (typeof localStorage !== 'undefined') {
      let stored = localStorage.getItem(this.#storageKey('collapsed'));
      if (stored === null || stored === 'true') {
        this.$.collapsed = true;
      }


      let savedWidth = localStorage.getItem(this.#storageKey('width'));
      if (savedWidth) this.#setSidebarWidth(savedWidth);
    }


    this.sub('collapsed', (val) => {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(this.#storageKey('collapsed'), String(val));

        if (val) {
          this.#clearSidebarWidth();
        } else {

          let w = localStorage.getItem(this.#storageKey('width'));
          if (w) {
            this.#setSidebarWidth(w);
          }
        }
      }
    });


    let handle = this.querySelector('.sb-resize-handle');
    if (handle) {
      let startX = 0;
      let startW = 0;

      let onMove = (e) => {
        let newWidth = Math.max(120, Math.min(600, startW + (e.clientX - startX)));
        this.#setSidebarWidth(newWidth);
        this.#setResizeActive(true);
      };

      let onUp = () => {
        handle.classList.remove('dragging');
        this.#setResizeActive(false);
        let w = this.offsetWidth;
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(this.#storageKey('width'), w);
        }
        if (typeof document !== 'undefined') {
          document.removeEventListener('pointermove', onMove);
          document.removeEventListener('pointerup', onUp);
        }
      };

      handle.addEventListener('pointerdown', (e) => {
        if (this.#isDisabled()) return;
        e.preventDefault();
        e.stopPropagation();
        startX = e.clientX;
        startW = this.offsetWidth;
        handle.classList.add('dragging');
        if (typeof document !== 'undefined') {
          document.addEventListener('pointermove', onMove);
          document.addEventListener('pointerup', onUp);
        }
      });
    }
  }

  #isDisabled() {
    return (
      this.hasAttribute('disabled') ||
      this.hasAttribute('sidebar-disabled') ||
      this.$['@disabled'] === true ||
      this.$['@disabled'] === 'true' ||
      this.$['@sidebar-disabled'] === true ||
      this.$['@sidebar-disabled'] === 'true'
    );
  }

  #storageKey(kind) {
    let base = String(this.$['@storage-key'] || this.getAttribute('storage-key') || '').trim();
    if (base) return `${base}:${kind}`;
    if (kind === 'collapsed') return STORAGE_KEY_COLLAPSED;
    if (kind === 'config') return STORAGE_KEY_CONFIG;
    if (kind === 'width') return STORAGE_KEY_WIDTH;
    return `sn-sidebar-${kind}`;
  }

  #syncDisabled() {
    let disabled = this.#isDisabled();
    this.toggleAttribute('data-disabled', disabled);
    if (disabled) {
      this.setAttribute('aria-hidden', 'true');
    } else {
      this.removeAttribute('aria-hidden');
    }
    this.inert = disabled;
    if (disabled) {
      this.$.editMode = false;
      this.$.collapsed = true;
    }
  }

  /**
   * Configure sidebar sections
   * @param {Array<{id: string, icon: string, label: string, disabled?: boolean, visible?: boolean}>} items
   * @returns {void}
   */
  setSections(items) {
    this.#setList('sections', items);

    if (this.routerSync) {
      this.#routerPanelSub?.remove();
      this.#routerPanelSub = this.sub('ROUTER/panel', (panel) => {
        this.#mapSections((s) => ({
          ...s,
          isActive: s.sectionId === panel,
        }));
      });
    }
  }

  /**
   * Configure the pinned group after the main list. Both share one scroll area: the group sits at the bottom
   * while everything fits and scrolls with the list otherwise. Its header, labelled by the host through the
   * `pinned-label` attribute, collapses it.
   * @param {Array<{id: string, icon: string, label: string, disabled?: boolean, visible?: boolean}>} items
   * @returns {void}
   */
  setPinnedSections(items) {
    this.#setList('pinnedSections', items);
    this.$.hasPinned = items.length > 0;
  }

  /**
   * Collapse or expand the pinned group without emitting sidebar-pinned-toggle (host-restored state).
   * @param {boolean} collapsed
   * @returns {void}
   */
  setPinnedCollapsed(collapsed) {
    this.$.pinnedCollapsed = Boolean(collapsed);
  }

  /**
   * Programmatically set the active section (highlight).
   * Use in multi-workspace scenarios where routerSync is disabled.
   * @param {string} sectionId — section ID to mark active
   */
  setActiveSection(sectionId) {
    this.$.activeSection = sectionId || '';
    this.#mapSections((s) => ({
      ...s,
      isActive: s.sectionId === sectionId,
    }));
  }

  /**
   * @param {string} key
   * @param {Array<{id: string, icon: string, label: string, disabled?: boolean, visible?: boolean}>} items
   */
  #setList(key, items) {
    this.#sourceItems[key] = items;
    ensureMaterialSymbols(items.map((item) => item.icon));
    let savedConfig = this.#loadConfig();
    this.$[key] = this.#buildSections(this.#orderItems(items, savedConfig), savedConfig);
  }

  /**
   * @param {Array<{id: string}>} items
   * @param {Array<{id: string, visible: boolean}>|null} config
   */
  #orderItems(items, config) {
    if (!config) return items;
    let orderMap = new Map(config.map((c, i) => [c.id, i]));
    return [...items].sort((a, b) => {
      let ai = orderMap.get(a.id) ?? 999;
      let bi = orderMap.get(b.id) ?? 999;
      return ai - bi;
    });
  }

  /**
   * @param {(section: Record<string, any>) => Record<string, any>} fn
   */
  #mapSections(fn) {
    for (let key of SECTION_LISTS) {
      this.$[key] = this.$[key].map(fn);
    }
  }

  /**
   * Build sections array from ordered items + config
   * @param {Array<{id: string, icon: string, label: string, disabled?: boolean, visible?: boolean, subPanels?: Array<any>}>} items
   * @param {Array<{id: string, visible: boolean}>|null} config
   */
  #buildSections(items, config) {
    let visibilityMap = config ? new Map(config.map((c) => [c.id, c.visible])) : null;

    return items.map((item) => this.#withItemLabels({
      sectionId: item.id,
      icon: item.icon,
      label: item.label,
      isActive: Boolean(this.$.activeSection) && item.id === this.$.activeSection,
      isVisible: visibilityMap
        ? (visibilityMap.get(item.id) ?? item.visible !== false)
        : item.visible !== false,
      isDisabled: Boolean(item.disabled),
      isExpanded: false,
      subPanels: item.subPanels || [],
    }));
  }

  /**
   * @param {Record<string, any>} section
   */
  #withItemLabels(section) {
    return {
      ...section,
      visibilityLabel: itemLabel(this.$['@visibility-label'], section.label),
      subPanels: (section.subPanels || []).map((panel) => ({
        ...panel,
        closeLabel: itemLabel(this.$['@close-panel-label'], panel.title),
      })),
    };
  }

  // Arrow keys, Home and End move the focus over the shown section items of both groups.
  #moveFocus(event) {
    let step = FOCUS_STEPS[event.key];
    let current = event.target?.closest?.('.sec-item');
    if (!step || !current) return;
    let items = [...this.querySelectorAll('.sec-item')].filter((item) => {
      return typeof item.getClientRects !== 'function' || item.getClientRects().length > 0;
    });
    let index = items.indexOf(current);
    if (index < 0) return;
    let next = items[Math.max(0, Math.min(items.length - 1, step(index, items.length)))];
    event.preventDefault();
    next?.focus();
  }

  /**
   * Toggle visibility of a section
   * @param {string} sectionId
   * @returns {void}
   */
  toggleVisibility(sectionId) {
    this.#mapSections((s) => {
      if (s.sectionId !== sectionId) return s;
      return { ...s, isVisible: !s.isVisible };
    });
    this.#saveConfig();
  }

  /**
   * Move section by drag (swap positions)
   * @param {number} fromIndex
   * @param {number} toIndex
   * @param {'sections'|'pinnedSections'} [list] the group both positions belong to
   */
  moveSection(fromIndex, toIndex, list = 'sections') {
    let arr = [...this.$[list]];
    let [moved] = arr.splice(fromIndex, 1);
    arr.splice(toIndex, 0, moved);
    this.$[list] = arr;
    this.#saveConfig();
  }

  /**
   * Reset sections to default order and visibility
   */
  resetConfig() {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(this.#storageKey('config'));
    }
    for (let key of SECTION_LISTS) {
      this.$[key] = this.#buildSections(this.#sourceItems[key], null);
    }
  }

  /**
   * Save current section order and visibility
   */
  #saveConfig() {
    let config = [...this.$.sections, ...this.$.pinnedSections].map((s) => ({
      id: s.sectionId,
      visible: s.isVisible,
    }));
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(this.#storageKey('config'), JSON.stringify(config));
    }
  }

  /**
   * Load saved section config
   * @returns {Array<{id: string, visible: boolean}>|null}
   */
  #loadConfig() {
    try {
      if (typeof localStorage !== 'undefined') {
        let raw = localStorage.getItem(this.#storageKey('config'));
        return raw ? JSON.parse(raw) : null;
      }
    } catch {
      return null;
    }
    return null;
  }

  /**
   * Update sub-panel list for a section
   * @param {string} sectionId
   * @param {Array<{title: string, icon: string}>} panels
   * @returns {void}
   */
  updateSubPanels(sectionId, panels) {
    this.#mapSections((s) => {
      if (s.sectionId !== sectionId) return s;
      return this.#withItemLabels({ ...s, subPanels: panels });
    });
  }

  /**
   * Mark sections as disabled (shown but not clickable)
   * @param {string[]} disabledIds - Section IDs to disable
   */
  setDisabledSections(disabledIds) {
    let disabledSet = new Set(disabledIds);
    this.#mapSections((s) => ({
      ...s,
      isDisabled: disabledSet.has(s.sectionId),
    }));
  }

  #setSidebarWidth(width) {
    let style = this.style;
    style.setProperty('width', `${width}px`);
    style.setProperty('min-width', `${width}px`);
  }

  #clearSidebarWidth() {
    let style = this.style;
    style.removeProperty('width');
    style.removeProperty('min-width');
  }

  #setResizeActive(active) {
    let style = this.style;
    if (active) {
      style.setProperty('transition', 'none');
    } else {
      style.removeProperty('transition');
    }
  }
}

LayoutSidebar.template = sidebarTemplate;
LayoutSidebar.rootStyles = sidebarStyles;
LayoutSidebar.addRootStyles(sidebarControlStyles);
LayoutSidebar.reg('layout-sidebar');
