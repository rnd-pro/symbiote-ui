import Symbiote from '@symbiotejs/symbiote';
import { slotProcessor } from '@symbiotejs/symbiote/core/slotProcessor.js';
import template from './SectionHeader.tpl.js';
import css from './SectionHeader.css.js';

const ATTR_TO_PROP = {
  heading: 'heading',
  description: 'description',
  icon: 'icon',
};

// Heading level announced for each header level; a pane header sits under the panel chrome, a section under a pane.
const ARIA_LEVELS = {
  pane: '2',
  section: '3',
};

/**
 * Pane or section header: one title, an optional description and icon, inline meta content and an actions slot,
 * with the geometry and type of a header level from themes/header-levels.js. All text comes from the host.
 */
export class SectionHeader extends Symbiote {
  static observedAttributes = [...Object.keys(ATTR_TO_PROP), 'level'];

  init$ = {
    heading: '',
    description: '',
    icon: '',
    ariaLevel: ARIA_LEVELS.section,
  };

  constructor() {
    super();
    this.templateProcessors.add(slotProcessor);
  }

  connectedCallback() {
    super.connectedCallback?.();
    for (let [attr, prop] of Object.entries(ATTR_TO_PROP)) {
      this.$[prop] = this.getAttribute(attr) ?? '';
    }
    this.#syncLevel();
  }

  attributeChangedCallback(name, oldValue, newValue) {
    if (oldValue === newValue) return;
    if (name === 'level') {
      this.#syncLevel();
      return;
    }
    let prop = ATTR_TO_PROP[name];
    if (prop) {
      this.$[prop] = newValue ?? '';
      return;
    }
    super.attributeChangedCallback?.(name, oldValue, newValue);
  }

  get level() {
    return this.getAttribute('level') === 'pane' ? 'pane' : 'section';
  }

  set level(value) {
    this.setAttribute('level', value === 'pane' ? 'pane' : 'section');
  }

  #syncLevel() {
    this.$.ariaLevel = ARIA_LEVELS[this.level];
  }
}

SectionHeader.template = template;
SectionHeader.rootStyles = css;
SectionHeader.reg('sn-section-header');

export default SectionHeader;
