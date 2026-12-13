import Symbiote from '@symbiotejs/symbiote';
import { slotProcessor } from '@symbiotejs/symbiote/core/slotProcessor.js';
import '../Skeleton/Skeleton.js';
import '../Progress/Progress.js';
import '../EmptyState/EmptyState.js';
import '../Banner/Banner.js';
import '../../control/Button/Button.js';
import template from './AsyncState.tpl.js';
import css from './AsyncState.css.js';

export const ASYNC_STATES = Object.freeze([
  'idle',
  'loading',
  'refreshing',
  'ready',
  'empty',
  'partial',
  'failed',
]);

const BUSY_STATES = new Set([
  'loading',
  'refreshing',
]);

const TIMING = {
  delay: {
    token: '--sn-async-state-delay',
    fallback: 250,
  },
  minVisible: {
    token: '--sn-async-state-min-visible',
    fallback: 400,
  },
};

/**
 * @param {unknown} value
 * @returns {number | null}
 */
function parseDuration(value) {
  let text = String(value ?? '').trim();
  if (!text) return null;
  let amount = Number.parseFloat(text);
  if (!Number.isFinite(amount)) return null;
  return text.endsWith('ms') || !text.endsWith('s') ? amount : amount * 1000;
}

export class AsyncState extends Symbiote {
  init$ = {
    state: 'idle',
    delay: '',
    minVisible: '',
    emptyText: '',
    failedText: '',
    partialText: '',
    errorText: '',
    retryText: '',
    statusText: '',
    showPlaceholder: false,
    showProgress: false,
    showMessage: false,
    showNotice: false,
    showMessageRetry: false,
    messageVariant: 'default',
    messageText: '',
    messageDetail: '',
    noticeVariant: 'warning',
    noticeText: '',
    onRetry: () => {
      this.dispatchEvent(new CustomEvent('async-state-retry', {
        bubbles: true,
        composed: true,
      }));
    },
  };

  #requested = 'idle';
  #view = 'idle';
  #indicatorShown = false;
  #indicatorShownAt = 0;
  #delayTimer = null;
  #holdTimer = null;

  constructor() {
    super();
    this.templateProcessors.add(slotProcessor);
  }

  get state() {
    return this.getAttribute('state') || 'idle';
  }

  set state(value) {
    this.setAttribute('state', String(value || 'idle'));
  }

  renderCallback() {
    this.sub('state', (value) => this.#onStateChange(value));
    for (let key of ['emptyText', 'failedText', 'partialText', 'errorText', 'retryText']) {
      this.sub(key, () => this.#render(), false);
    }
  }

  destroyCallback() {
    this.#clearTimers();
  }

  #onStateChange(value) {
    this.#requested = ASYNC_STATES.includes(value) ? value : 'idle';
    if (BUSY_STATES.has(this.#requested)) {
      this.#clearHold();
      this.#view = this.#requested;
      if (!this.#indicatorShown && !this.#delayTimer) {
        let delay = this.#timing('delay');
        if (delay > 0) {
          this.#delayTimer = setTimeout(() => {
            this.#delayTimer = null;
            this.#showIndicator();
          }, delay);
        } else {
          this.#showIndicator();
          return;
        }
      }
      this.#render();
      return;
    }
    clearTimeout(this.#delayTimer);
    this.#delayTimer = null;
    if (this.#indicatorShown) {
      let remaining = this.#timing('minVisible') - (performance.now() - this.#indicatorShownAt);
      if (remaining > 0) {
        this.#clearHold();
        this.#holdTimer = setTimeout(() => {
          this.#holdTimer = null;
          this.#settle();
        }, remaining);
        return;
      }
    }
    this.#settle();
  }

  #showIndicator() {
    this.#indicatorShown = true;
    this.#indicatorShownAt = performance.now();
    this.#render();
  }

  #settle() {
    this.#indicatorShown = false;
    this.#view = this.#requested;
    this.#render();
  }

  #clearHold() {
    clearTimeout(this.#holdTimer);
    this.#holdTimer = null;
  }

  #clearTimers() {
    clearTimeout(this.#delayTimer);
    this.#delayTimer = null;
    this.#clearHold();
  }

  /**
   * @param {'delay' | 'minVisible'} kind
   * @returns {number}
   */
  #timing(kind) {
    let { token, fallback } = TIMING[kind];
    let fromAttribute = parseDuration(this.$[kind]);
    if (fromAttribute !== null) return fromAttribute;
    let fromToken = parseDuration(globalThis.getComputedStyle?.(this)?.getPropertyValue(token));
    return fromToken ?? fallback;
  }

  #render() {
    let view = this.#view;
    let failed = view === 'failed';
    let refreshFailed = view === 'ready' && Boolean(this.$.errorText);
    let notice = refreshFailed || (view === 'partial' && Boolean(this.$.partialText));
    this.set$({
      showPlaceholder: view === 'loading' && this.#indicatorShown,
      showProgress: view === 'refreshing' && this.#indicatorShown,
      showMessage: view === 'empty' || failed,
      showMessageRetry: failed && Boolean(this.$.retryText),
      messageVariant: failed ? 'error' : 'default',
      messageText: (failed ? this.$.failedText : this.$.emptyText) || '',
      messageDetail: failed ? this.$.errorText || '' : '',
      showNotice: notice,
      noticeVariant: refreshFailed ? 'error' : 'warning',
      noticeText: (refreshFailed ? this.$.failedText : this.$.partialText) || '',
    });
    this.setAttribute('data-state', view);
    if (BUSY_STATES.has(view)) {
      this.setAttribute('aria-busy', 'true');
    } else {
      this.removeAttribute('aria-busy');
    }
  }
}

AsyncState.bindAttributes({
  state: 'state',
  delay: 'delay',
  'min-visible': 'minVisible',
  'empty-text': 'emptyText',
  'failed-text': 'failedText',
  'partial-text': 'partialText',
  'error-text': 'errorText',
  'retry-text': 'retryText',
  'status-text': 'statusText',
});

AsyncState.template = template;
AsyncState.rootStyles = css;
AsyncState.reg('sn-async-state');

export default AsyncState;
