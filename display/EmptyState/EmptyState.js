import Symbiote from '@symbiotejs/symbiote';
import { slotProcessor } from '@symbiotejs/symbiote/core/slotProcessor.js';
import template from './EmptyState.tpl.js';
import css from './EmptyState.css.js';

const VARIANT_ROLES = {
  error: 'alert',
};

export class EmptyState extends Symbiote {
  static observedAttributes = ['variant', 'label'];

  #hostRole = null;

  constructor() {
    super();
    this.templateProcessors.add(slotProcessor);
  }

  connectedCallback() {
    super.connectedCallback?.();
    if (this.#hostRole === null) {
      this.#hostRole = this.getAttribute('role') || '';
    }
    this.#syncRole();
    if (this.hasAttribute('label')) {
      this.setAttribute('aria-label', this.getAttribute('label'));
    }
  }

  get variant() {
    return this.getAttribute('variant') || 'default';
  }

  set variant(value) {
    if (value && value !== 'default') {
      this.setAttribute('variant', String(value));
    } else {
      this.removeAttribute('variant');
    }
  }

  attributeChangedCallback(name, oldValue, newValue) {
    if (oldValue === newValue) return;
    if (name === 'variant') {
      this.#syncRole();
    } else if (name === 'label') {
      if (newValue) {
        this.setAttribute('aria-label', newValue);
      } else {
        this.removeAttribute('aria-label');
      }
    } else {
      super.attributeChangedCallback?.(name, oldValue, newValue);
    }
  }

  #syncRole() {
    if (this.#hostRole === null) return;
    this.setAttribute('role', this.#hostRole || VARIANT_ROLES[this.variant] || 'region');
  }
}

EmptyState.template = template;
EmptyState.rootStyles = css;
EmptyState.reg('sn-empty-state');

export default EmptyState;
