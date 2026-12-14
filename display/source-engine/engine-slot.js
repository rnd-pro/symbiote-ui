import { SOURCE_ENGINE_EVENTS, SOURCE_ENGINE_STATES } from './contract.js';

/**
 * The engine side of a source host: loads the engine on the first request, mounts one handle and reports the
 * state. The host keeps its basic viewer while the state is basic, loading or failed.
 */
export class SourceEngineSlot {
  /** @type {(() => Promise<any>) | null} */
  #load = null;
  #state = SOURCE_ENGINE_STATES.basic;
  #engine = null;
  #handle = null;
  #error = null;
  #disposed = false;
  /** @type {Promise<any> | null} */
  #pending = null;

  /**
   * @param {HTMLElement} host dispatches the state event
   * @param {object} options
   * @param {(engine: any) => any} options.mount creates the engine handle
   * @param {(state: string) => void} [options.onState]
   */
  constructor(host, options) {
    this.host = host;
    this.mount = options.mount;
    this.onState = options.onState || (() => {});
  }

  get state() {
    return this.#state;
  }

  get handle() {
    return this.#handle;
  }

  get engineId() {
    return this.#engine?.id || '';
  }

  get error() {
    return this.#error;
  }

  /**
   * @param {(() => Promise<any>) | null} load shared loader from createSourceEngineLoader, or null for the basic viewer
   * @returns {boolean} whether the loader changed
   */
  setLoader(load) {
    let next = typeof load === 'function' ? load : null;
    if (this.#load === next) return false;
    this.reset();
    this.#load = next;
    return true;
  }

  /** @returns {Promise<any>} the handle, or null when the host stays on its basic viewer */
  async request() {
    if (!this.#load || this.#state === SOURCE_ENGINE_STATES.failed) return this.#handle;
    if (this.#state === SOURCE_ENGINE_STATES.ready) return this.#handle;
    if (this.#pending) return this.#pending;
    let load = this.#load;
    this.#setState(SOURCE_ENGINE_STATES.loading);
    this.#pending = Promise.resolve()
      .then(load)
      .then((engine) => {
        if (this.#disposed || load !== this.#load) return null;
        this.#engine = engine;
        this.#handle = this.mount(engine);
        this.#setState(SOURCE_ENGINE_STATES.ready);
        return this.#handle;
      })
      .catch((error) => {
        if (this.#disposed || load !== this.#load) return null;
        this.#error = error;
        this.#handle = null;
        this.#setState(SOURCE_ENGINE_STATES.failed);
        return null;
      })
      .finally(() => {
        this.#pending = null;
      });
    return this.#pending;
  }

  #setState(state) {
    this.#state = state;
    this.onState(state);
    this.host.dispatchEvent(new CustomEvent(SOURCE_ENGINE_EVENTS.state, {
      bubbles: true,
      composed: true,
      detail: {
        state,
        engine: this.engineId,
        error: this.#error ? String(this.#error.message || this.#error) : '',
      },
    }));
  }

  /**
   * Replaces the handle with a fresh mount of the loaded engine, for host options that a handle takes only at mount.
   * @returns {any} the new handle, or null before the engine is ready
   */
  remount() {
    if (this.#state !== SOURCE_ENGINE_STATES.ready || !this.#engine) return null;
    this.#handle?.dispose();
    this.#handle = this.mount(this.#engine);
    return this.#handle;
  }

  reset() {
    this.#handle?.dispose();
    this.#handle = null;
    this.#engine = null;
    this.#error = null;
    this.#pending = null;
    if (this.#state !== SOURCE_ENGINE_STATES.basic) {
      this.#state = SOURCE_ENGINE_STATES.basic;
      this.onState(this.#state);
    }
  }

  dispose() {
    this.#disposed = true;
    this.#handle?.dispose();
    this.#handle = null;
  }
}
