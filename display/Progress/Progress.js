import Symbiote from '@symbiotejs/symbiote';
import { progressBarTemplate, progressRingTemplate, spinnerTemplate } from './Progress.tpl.js';
import css from './Progress.css.js';

/**
 * Mirrors the host-supplied `label` attribute into the accessible name.
 * @param {HTMLElement} element
 */
function syncLabel(element) {
  let label = element.getAttribute('label');
  if (label) {
    element.setAttribute('aria-label', label);
  } else {
    element.removeAttribute('aria-label');
  }
}

export class ProgressBar extends Symbiote {
  static observedAttributes = ['value', 'max', 'indeterminate', 'label'];

  init$ = {
    value: 0,
    max: 100,
    indeterminate: false,
    percentageHtml: '0%',
  };

  connectedCallback() {
    super.connectedCallback?.();
    if (!this.hasAttribute('role')) {
      this.setAttribute('role', 'progressbar');
    }
    this.setAttribute('aria-valuemin', '0');
    if (this.hasAttribute('value')) {
      this.$.value = Number(this.getAttribute('value') || 0);
    }
    if (this.hasAttribute('max')) {
      this.$.max = Number(this.getAttribute('max') || 100);
    }
    if (this.hasAttribute('indeterminate')) {
      this.$.indeterminate = true;
    }
    syncLabel(this);
    this.#render();
  }

  get value() {
    return Number(this.getAttribute('value') || 0);
  }

  set value(val) {
    this.setAttribute('value', String(val));
  }

  get max() {
    return Number(this.getAttribute('max') || 100);
  }

  set max(val) {
    this.setAttribute('max', String(val));
  }

  get indeterminate() {
    return this.hasAttribute('indeterminate');
  }

  set indeterminate(val) {
    if (val) {
      this.setAttribute('indeterminate', '');
    } else {
      this.removeAttribute('indeterminate');
    }
  }

  attributeChangedCallback(name, oldValue, newValue) {
    if (oldValue === newValue) return;
    if (!this.isConnected) return;
    if (name === 'value') {
      this.$.value = Number(newValue || 0);
      this.#render();
    } else if (name === 'max') {
      this.$.max = Number(newValue || 100);
      this.#render();
    } else if (name === 'indeterminate') {
      this.$.indeterminate = newValue !== null;
      this.#render();
    } else if (name === 'label') {
      syncLabel(this);
    } else {
      super.attributeChangedCallback?.(name, oldValue, newValue);
    }
  }

  #render() {
    const value = this.$.value;
    const max = this.$.max;
    const indet = this.$.indeterminate;

    if (indet) {
      this.setAttribute('indeterminate', '');
      this.removeAttribute('aria-valuenow');
      this.$.percentageHtml = 'auto';
    } else {
      this.removeAttribute('indeterminate');
      const percentage = Math.min(100, Math.max(0, (value / max) * 100));
      this.setAttribute('aria-valuenow', String(value));
      this.setAttribute('aria-valuemax', String(max));
      this.$.percentageHtml = `${percentage}%`;
    }
  }
}

ProgressBar.template = progressBarTemplate;
ProgressBar.rootStyles = css;
ProgressBar.reg('sn-progress-bar');

export class ProgressRing extends Symbiote {
  static observedAttributes = ['value', 'max', 'indeterminate', 'label'];

  init$ = {
    value: 0,
    max: 100,
    indeterminate: false,
    strokeDashArray: '100.53',
    strokeDashOffset: '100.53',
  };

  connectedCallback() {
    super.connectedCallback?.();
    if (!this.hasAttribute('role')) {
      this.setAttribute('role', 'progressbar');
    }
    this.setAttribute('aria-valuemin', '0');
    if (this.hasAttribute('value')) {
      this.$.value = Number(this.getAttribute('value') || 0);
    }
    if (this.hasAttribute('max')) {
      this.$.max = Number(this.getAttribute('max') || 100);
    }
    if (this.hasAttribute('indeterminate')) {
      this.$.indeterminate = true;
    }
    syncLabel(this);
    this.#render();
  }

  get value() {
    return Number(this.getAttribute('value') || 0);
  }

  set value(val) {
    this.setAttribute('value', String(val));
  }

  get max() {
    return Number(this.getAttribute('max') || 100);
  }

  set max(val) {
    this.setAttribute('max', String(val));
  }

  get indeterminate() {
    return this.hasAttribute('indeterminate');
  }

  set indeterminate(val) {
    if (val) {
      this.setAttribute('indeterminate', '');
    } else {
      this.removeAttribute('indeterminate');
    }
  }

  attributeChangedCallback(name, oldValue, newValue) {
    if (oldValue === newValue) return;
    if (!this.isConnected) return;
    if (name === 'value') {
      this.$.value = Number(newValue || 0);
      this.#render();
    } else if (name === 'max') {
      this.$.max = Number(newValue || 100);
      this.#render();
    } else if (name === 'indeterminate') {
      this.$.indeterminate = newValue !== null;
      this.#render();
    } else if (name === 'label') {
      syncLabel(this);
    } else {
      super.attributeChangedCallback?.(name, oldValue, newValue);
    }
  }

  #render() {
    const value = this.$.value;
    const max = this.$.max;
    const indet = this.$.indeterminate;

    const circumference = 2 * Math.PI * 16; // 100.53
    this.$.strokeDashArray = `${circumference}`;

    if (indet) {
      this.setAttribute('indeterminate', '');
      this.removeAttribute('aria-valuenow');
      this.$.strokeDashOffset = `${circumference * 0.25}`;
    } else {
      this.removeAttribute('indeterminate');
      const percentage = Math.min(100, Math.max(0, (value / max) * 100));
      const offset = circumference - (percentage / 100) * circumference;
      this.setAttribute('aria-valuenow', String(value));
      this.setAttribute('aria-valuemax', String(max));
      this.$.strokeDashOffset = `${offset}`;
    }
  }
}

ProgressRing.template = progressRingTemplate;
ProgressRing.rootStyles = css;
ProgressRing.reg('sn-progress-ring');

export class Spinner extends Symbiote {
  static observedAttributes = ['label'];

  connectedCallback() {
    super.connectedCallback?.();
    if (!this.hasAttribute('role')) {
      this.setAttribute('role', 'progressbar');
    }
    syncLabel(this);
  }

  attributeChangedCallback(name, oldValue, newValue) {
    if (oldValue === newValue) return;
    if (name === 'label') {
      if (this.isConnected) syncLabel(this);
    } else {
      super.attributeChangedCallback?.(name, oldValue, newValue);
    }
  }
}

Spinner.template = spinnerTemplate;
Spinner.rootStyles = css;
Spinner.reg('sn-spinner');
