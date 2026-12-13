/* global ResizeObserver, requestAnimationFrame, cancelAnimationFrame */
/**
 * Keeps a requested fit while the user has not moved the viewport: when the observed
 * container changes size (a split drag, a drawer, a window resize, or a hidden panel
 * becoming visible), the fit runs again with the same options.
 *
 * @module symbiote-ui/canvas/ViewportAutoFit
 */
export class ViewportAutoFit {
  /** @type {(options: Object) => void} */
  #fit;
  /** @type {Object|null} */
  #options = null;
  /** @type {ResizeObserver|null} */
  #observer = null;
  #frame = 0;
  /** @type {{width: number, height: number}|null} */
  #size = null;
  /** @type {Set<string>} */
  #holds = new Set();
  #resizedWhileHeld = false;

  /**
   * @param {(options: Object) => void} fit
   */
  constructor(fit) {
    this.#fit = fit;
  }

  get armed() {
    return this.#options !== null;
  }

  get held() {
    return this.#holds.size > 0;
  }

  /**
   * Pause refits while an outside controller (a tour, a presenter) drives the camera.
   * A resize during the hold refits once the last hold is released.
   * @param {string} reason
   */
  hold(reason) {
    this.#holds.add(reason);
    this.#cancelFrame();
  }

  /** @param {string} reason */
  releaseHold(reason) {
    this.#holds.delete(reason);
    if (this.held || !this.#resizedWhileHeld) return;
    this.#resizedWhileHeld = false;
    this.#scheduleFit();
  }

  /**
   * Remember fit options to repeat after each container resize.
   * @param {Object} [options]
   */
  arm(options = {}) {
    this.#options = { ...options };
  }

  /** Stop refitting, for example after a manual pan, zoom or focus. */
  release() {
    this.#options = null;
    this.#resizedWhileHeld = false;
    this.#cancelFrame();
  }

  /**
   * @param {Element} element
   */
  observe(element) {
    if (this.#observer || !element || typeof ResizeObserver !== 'function') return;
    this.#observer = new ResizeObserver((entries) => {
      let rect = entries[entries.length - 1]?.contentRect;
      if (rect) this.handleResize(rect.width, rect.height);
    });
    this.#observer.observe(element);
  }

  /**
   * @param {number} width
   * @param {number} height
   */
  handleResize(width, height) {
    let size = {
      width: Math.round(width),
      height: Math.round(height),
    };
    let previous = this.#size;
    this.#size = size;
    if (!this.#options || size.width === 0 || size.height === 0) return;
    if (previous && previous.width === size.width && previous.height === size.height) return;
    if (this.held) {
      this.#resizedWhileHeld = true;
      return;
    }
    this.#scheduleFit();
  }

  #scheduleFit() {
    if (!this.#options) return;
    this.#cancelFrame();
    if (typeof requestAnimationFrame !== 'function') {
      this.#fit({ ...this.#options });
      return;
    }
    this.#frame = requestAnimationFrame(() => {
      this.#frame = 0;
      if (this.#options) this.#fit({ ...this.#options });
    });
  }

  disconnect() {
    this.release();
    this.#observer?.disconnect();
    this.#observer = null;
    this.#size = null;
  }

  #cancelFrame() {
    if (!this.#frame) return;
    if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(this.#frame);
    this.#frame = 0;
  }
}

export default ViewportAutoFit;
