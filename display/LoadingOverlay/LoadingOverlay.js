import Symbiote from '@symbiotejs/symbiote';
import template from './LoadingOverlay.tpl.js';
import css from './LoadingOverlay.css.js';
import { translate } from '../../locale/index.js';

const FADE_MS = 350;

export class LoadingOverlay extends Symbiote {
  init$ = {
    label: translate('loading.label'),
    pct: 0,
    phase: translate('loading.initializing'),
    sub: '',
    isHidden: false,
    failed: false,
    failedText: '',
  };

  #hideTimer = null;
  #busyRegion = null;

  renderCallback() {
    if (!this.hasAttribute('role')) this.setAttribute('role', 'progressbar');
    this.setAttribute('aria-valuemin', '0');
    this.setAttribute('aria-valuemax', '100');

    this.sub('isHidden', (value) => {
      this.toggleAttribute('hidden-state', Boolean(value));
      this.#syncBusyRegion();
    });
    this.sub('failed', (failed) => {
      this.toggleAttribute('failed', Boolean(failed));
      this.setAttribute('role', failed ? 'alert' : 'progressbar');
      if (failed) {
        this.removeAttribute('aria-valuenow');
      } else {
        this.setAttribute('aria-valuenow', String(this.$.pct));
      }
      this.#syncBusyRegion();
      this._syncValueText();
    });
    this.sub('label', (label) => {
      if (label) {
        this.setAttribute('aria-label', label);
      } else {
        this.removeAttribute('aria-label');
      }
    });
    this.sub('pct', (value) => {
      let pct = Number.isFinite(Number(value)) ? Math.max(0, Math.min(100, Number(value))) : 0;
      this.style.setProperty('--sn-loading-progress', `${pct}%`);
      this.setAttribute('aria-valuenow', String(pct));
    });
    this.sub('phase', () => this._syncValueText());
    this.sub('sub', () => this._syncValueText());
  }

  destroyCallback() {
    clearTimeout(this.#hideTimer);
    this.#releaseBusyRegion();
  }

  _syncValueText() {
    let text = this.$.failed ? '' : [this.$.phase, this.$.sub].filter(Boolean).join(': ');
    if (text) {
      this.setAttribute('aria-valuetext', text);
    } else {
      this.removeAttribute('aria-valuetext');
    }
  }

  // The covered region is busy while the overlay shows progress; a failed or hidden overlay releases it.
  #syncBusyRegion() {
    if (!this.$.isHidden && !this.$.failed) {
      let region = this.parentElement;
      if (region && region !== this.#busyRegion) {
        this.#releaseBusyRegion();
        this.#busyRegion = region;
      }
      this.#busyRegion?.setAttribute('aria-busy', 'true');
    } else {
      this.#releaseBusyRegion();
    }
  }

  #releaseBusyRegion() {
    this.#busyRegion?.removeAttribute('aria-busy');
    this.#busyRegion = null;
  }

  show() {
    clearTimeout(this.#hideTimer);
    this.#hideTimer = null;
    this.hidden = false;
    this.set$({
      failed: false,
      isHidden: false,
    });
  }

  hide(onComplete) {
    clearTimeout(this.#hideTimer);
    this.$.isHidden = true;
    this.#hideTimer = setTimeout(() => {
      this.#hideTimer = null;
      this.hidden = true;
      onComplete?.();
    }, FADE_MS);
  }

  /**
   * Shows the failure text in place of the progress track; without an argument the
   * `failed-text` attribute value is kept.
   * @param {string} [text]
   */
  fail(text = '') {
    clearTimeout(this.#hideTimer);
    this.#hideTimer = null;
    this.hidden = false;
    if (text) {
      this.$.failedText = text;
    }
    this.set$({
      failed: true,
      isHidden: false,
    });
  }

  setProgress(pct, phase, sub = '') {
    let value = Number(pct);
    this.$.pct = Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : 0;
    this.$.phase = phase || '';
    this.$.sub = sub || '';
  }
}

LoadingOverlay.bindAttributes({
  label: 'label',
  'failed-text': 'failedText',
});

LoadingOverlay.template = template;
LoadingOverlay.rootStyles = css;
LoadingOverlay.reg('sn-loading-overlay');

export default LoadingOverlay;
