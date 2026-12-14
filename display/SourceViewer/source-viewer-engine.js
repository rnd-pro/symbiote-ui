import { translate } from '../../locale/index.js';
import { SourceEngineSlot } from '../source-engine/engine-slot.js';
import {
  SOURCE_ENGINE_EVENTS,
  SOURCE_ENGINE_STATES,
  createSourceAnchor,
  diagnosticsToDecorations,
} from '../source-engine/contract.js';

const NOTE_KEYS = Object.freeze({
  [SOURCE_ENGINE_STATES.loading]: [
    'engine-loading-text',
    'sourceEngine.loading',
  ],
  [SOURCE_ENGINE_STATES.failed]: [
    'engine-failed-text',
    'sourceEngine.failed',
  ],
});

function emit(host, type, detail) {
  host.dispatchEvent(new CustomEvent(type, {
    bubbles: true,
    composed: true,
    detail,
  }));
}

/**
 * Source text of a source-viewer through an optional engine. The viewer's code-block stays the basic viewer: it
 * shows the text while the engine loads, when it fails, and for rendered, image and directory views.
 */
export class SourceViewerEngine {
  /** @type {{ text: string, language: string, path: string, repository: string, revision: string } | null} */
  #document = null;
  #diagnostics = [];
  /** A line revealed while the engine was loading: shown once the engine takes the document. */
  #pendingLine = null;

  /**
   * @param {HTMLElement & { $: any, getCodeBlock: () => any }} viewer
   * @param {(document: { text: string, language: string }) => void} showInCodeBlock
   */
  constructor(viewer, showInCodeBlock) {
    this.viewer = viewer;
    this.showInCodeBlock = showInCodeBlock;
    this.slot = new SourceEngineSlot(viewer, {
      mount: (engine) => this.#mount(engine),
      onState: (state) => this.#syncState(state),
    });
  }

  get handle() {
    return this.slot.handle;
  }

  get active() {
    return Boolean(this.slot.handle && this.#document);
  }

  setLoader(load) {
    let wasActive = this.active;
    if (!this.slot.setLoader(load)) return;
    this.viewer.toggleAttribute('engine-active', false);
    if (wasActive) this.showInCodeBlock(this.#document);
    if (this.#document) this.showText(this.#document);
  }

  /**
   * Shows source text; returns true when the engine took it, false when the code-block should show it.
   * @param {{ text: string, language: string, path: string, repository?: string, revision?: string }} document
   */
  showText(document) {
    this.#pendingLine = null;
    this.#document = {
      repository: '',
      revision: '',
      ...document,
    };
    if (this.slot.handle) {
      this.#syncDisplay();
      return true;
    }
    this.viewer.toggleAttribute('engine-active', false);
    this.slot.request().then((handle) => {
      if (handle && this.#document) this.#syncDisplay();
    });
    return false;
  }

  /** Something other than source text (rendered Markdown, an image, a directory) takes the view. */
  showOther() {
    this.#document = null;
    this.#pendingLine = null;
    this.viewer.toggleAttribute('engine-active', false);
  }

  setDiagnostics(messages) {
    this.#diagnostics = Array.isArray(messages) ? messages : [];
    if (this.active) this.slot.handle.setDecorations(diagnosticsToDecorations(this.#diagnostics));
  }

  revealLine(line) {
    if (this.active) return this.slot.handle.revealLine(line);
    if (this.#document) this.#pendingLine = line;
    return null;
  }

  getSelection() {
    return this.active ? this.slot.handle.getSelection() : null;
  }

  positionAt(point) {
    return this.active ? this.slot.handle.positionAt(point) : null;
  }

  /** @returns {boolean} whether the engine view took focus */
  focus() {
    if (!this.active) return false;
    this.slot.handle.focus();
    return true;
  }

  #syncDisplay() {
    let handle = this.slot.handle;
    if (!handle || !this.#document) return;
    handle.setDocument(this.#document);
    handle.setDecorations(diagnosticsToDecorations(this.#diagnostics));
    if (this.#pendingLine) handle.revealLine(this.#pendingLine);
    this.#pendingLine = null;
    let codeBlock = this.viewer.getCodeBlock();
    if (codeBlock?.$) codeBlock.$.code = '';
    this.viewer.toggleAttribute('engine-active', true);
  }

  #mount(engine) {
    let container = this.viewer.querySelector('.sv-engine');
    return engine.mountView(container, {
      document: this.#document || {
        text: '',
      },
      labels: {
        content: this.viewer.getAttribute('engine-content-label') || '',
      },
      phrases: this.viewer.enginePhrases || {},
      onSelectionChange: (range) => emit(this.viewer, SOURCE_ENGINE_EVENTS.selection, {
        path: this.#document?.path || '',
        ...range,
      }),
      onCommentRequest: (request) => emit(this.viewer, SOURCE_ENGINE_EVENTS.comment, {
        anchor: createSourceAnchor(this.#document || {}, request),
      }),
    });
  }

  #syncState(state) {
    this.viewer.setAttribute('engine-state', state);
    let [attribute, key] = NOTE_KEYS[state] || [];
    this.viewer.$.engineNote = attribute ? this.viewer.getAttribute(attribute) || translate(key) : '';
  }

  dispose() {
    this.slot.dispose();
  }
}
