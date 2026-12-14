import Symbiote from '@symbiotejs/symbiote';
import template from './SourceDiff.tpl.js';
import css from './SourceDiff.css.js';
import { ensureMaterialSymbols } from '../../icons/MaterialSymbols.js';
import { translate } from '../../locale/index.js';
import { SourceEngineSlot } from '../source-engine/engine-slot.js';
import {
  SOURCE_DIFF_LAYOUTS,
  SOURCE_ENGINE_STATES,
  createSourceAnchor,
  hunkLineRange,
  normalizeEngineDiff,
} from '../source-engine/contract.js';
import { escapeHtml } from '../escape-html.js';
import { renderDiffTable } from './source-diff-render.js';

const LAYOUT_TOGGLE = Object.freeze({
  unified: {
    next: 'side-by-side',
    icon: 'splitscreen',
    key: 'sourceDiff.sideBySide',
  },
  'side-by-side': {
    next: 'unified',
    icon: 'view_headline',
    key: 'sourceDiff.unified',
  },
});

const ENGINE_NOTE = Object.freeze({
  [SOURCE_ENGINE_STATES.loading]: [
    'engine-loading-text',
    'sourceEngine.loading',
  ],
  [SOURCE_ENGINE_STATES.failed]: [
    'engine-failed-text',
    'sourceEngine.failed',
  ],
});

function emit(el, type, detail = {}) {
  el.dispatchEvent(new CustomEvent(type, {
    bubbles: true,
    composed: true,
    detail,
  }));
}

export class SourceDiff extends Symbiote {
  static observedAttributes = [
    'readonly',
    'commentable',
    'layout',
  ];

  #diffData = null;
  #engine = new SourceEngineSlot(this, {
    mount: (engine) => this.#mountEngine(engine),
    onState: (state) => this.#syncEngineState(state),
  });

  init$ = {
    readonly: false,
    commentable: false,
    path: '',
    statsText: '',
    layout: 'unified',
    layoutIcon: 'splitscreen',
    layoutText: translate('sourceDiff.sideBySide'),
    acceptAllText: translate('sourceDiff.acceptAll'),
    rejectAllText: translate('sourceDiff.rejectAll'),
    requestChangesText: translate('sourceDiff.requestChanges'),
    engineNote: '',
    diffHtml: '',

    onToggleLayout: () => this.setLayout(LAYOUT_TOGGLE[this.$.layout].next),

    onAcceptAll: () => {
      emit(this, 'sn-review-accept', this.#reviewDetail());
    },

    onRejectAll: () => {
      emit(this, 'sn-review-reject', this.#reviewDetail());
    },

    onRequestChanges: () => {
      emit(this, 'sn-review-request-change', this.#reviewDetail());
    },

    onBodyClick: (event) => {
      let hunkBtn = event.target?.closest('.sn-source-diff-hunk-btn');
      if (hunkBtn) {
        event.stopPropagation();
        let index = parseInt(hunkBtn.dataset.hunkIndex);
        let action = hunkBtn.dataset.action;
        let hunk = this.#diffData?.hunks?.[index];
        if (!hunk) return;
        if (action === 'comment') {
          this.#requestComment({
            side: 'modified',
            ...(hunkLineRange(hunk, 'modified') || hunkLineRange(hunk, 'original')),
            hunkIndex: index,
          });
        } else if ([
          'accept',
          'reject',
          'request-change',
        ].includes(action)) {
          emit(this, `sn-review-${action}`, {
            ...this.#reviewDetail('hunk'),
            hunkIndex: index,
            hunk,
          });
        }
        return;
      }

      let commentBtn = event.target?.closest('.sn-source-diff-comment-btn');
      if (commentBtn) {
        event.stopPropagation();
        this.#requestComment({
          side: commentBtn.dataset.side === 'original' ? 'original' : 'modified',
          startLine: parseInt(commentBtn.dataset.line),
        });
      }
    },

    onBodyKeydown: (event) => this.#moveCommentFocus(event),
  };

  connectedCallback() {
    super.connectedCallback?.();
    this.$.readonly = this.hasAttribute('readonly');
    this.$.commentable = this.hasAttribute('commentable');
    this.#render();
  }

  attributeChangedCallback(name, oldValue, newValue) {
    if (oldValue === newValue) return;
    if (name === 'readonly' || name === 'commentable') {
      this.$[name] = newValue !== null;
      this.#engine.remount();
      this.#render();
      return;
    }
    if (name === 'layout') {
      this.setLayout(newValue);
      return;
    }
    super.attributeChangedCallback?.(name, oldValue, newValue);
  }

  destroyCallback() {
    super.destroyCallback?.();
    this.#engine.dispose();
  }

  get commentsEnabled() {
    return this.$.commentable || !this.$.readonly;
  }

  /**
   * Shows the diff through an engine once it loads; the table stays the basic view meanwhile and when loading fails.
   * @param {(() => Promise<any>) | null} load shared loader from createSourceEngineLoader, or null for the table only
   */
  setSourceEngine(load) {
    if (!this.#engine.setLoader(load)) return;
    this.toggleAttribute('engine-active', false);
    this.#render();
  }

  getSourceEngineState() {
    return {
      state: this.#engine.state,
      engine: this.#engine.engineId,
      active: this.hasAttribute('engine-active'),
    };
  }

  /**
   * @param {string} layout unified or side-by-side
   */
  setLayout(layout) {
    if (!SOURCE_DIFF_LAYOUTS.includes(layout)) return this.$.layout;
    let toggle = LAYOUT_TOGGLE[layout];
    this.$ = {
      layout,
      layoutIcon: toggle.icon,
      layoutText: translate(toggle.key),
    };
    this.#engine.handle?.setLayout(layout);
    this.#render();
    return layout;
  }

  /**
   * @param {object} data hunks plus optional repository, revision and full original and modified texts
   */
  setDiffData(data = {}) {
    this.#diffData = normalizeEngineDiff(data);

    let additions = 0;
    let deletions = 0;
    for (let hunk of this.#diffData.hunks) {
      for (let line of hunk.lines) {
        if (line.type === 'addition') additions++;
        if (line.type === 'deletion') deletions++;
      }
    }
    // The `$` setter also works before the diff is connected.
    this.$ = {
      path: this.#diffData.path || this.#diffData.modifiedPath || this.#diffData.originalPath || '',
      statsText: translate('sourceDiff.stats', {
        additions,
        deletions,
      }),
    };

    this.#engine.handle?.setDiff(this.#diffData);
    this.#render();
  }

  getDiffData() {
    return this.#diffData;
  }

  getChunks() {
    return this.#engine.handle?.getChunks() || [];
  }

  /**
   * Scrolls to one change; the engine also moves its cursor there.
   * @param {number} index hunk index
   * @returns {boolean} whether the change exists
   */
  revealChunk(index) {
    if (!Number.isInteger(index) || index < 0 || index >= (this.#diffData?.hunks.length || 0)) return false;
    if (this.#engine.handle) return this.#engine.handle.revealChunk(index);
    let hunk = this.querySelector(`.sn-source-diff-hunk[data-hunk-index="${index}"]`);
    hunk?.scrollIntoView({
      block: 'start',
    });
    return Boolean(hunk);
  }

  #reviewDetail(mode = 'all') {
    return {
      path: this.$.path,
      mode,
      repository: this.#diffData?.repository || '',
      revision: this.#diffData?.revision || '',
      diffData: this.#diffData,
    };
  }

  #requestComment(request) {
    let hunkIndex = Number.isInteger(request.hunkIndex) ? request.hunkIndex : null;
    if (hunkIndex == null) {
      let key = request.side === 'original' ? 'originalLineNumber' : 'modifiedLineNumber';
      hunkIndex = this.#diffData?.hunks.findIndex((hunk) => hunk.lines.some((line) => line[key] === request.startLine));
    }
    let hunk = this.#diffData?.hunks[hunkIndex];
    let anchor = createSourceAnchor(this.#diffData || {}, {
      ...request,
      path: this.$.path,
      hunkIndex: hunk ? hunkIndex : null,
      hunkHeader: request.hunkHeader || hunk?.header || '',
    });
    emit(this, 'sn-diff-comment-add', {
      path: anchor.path,
      line: anchor.startLine,
      side: anchor.side,
      startLine: anchor.startLine,
      endLine: anchor.endLine,
      hunkIndex: anchor.hunkIndex,
      hunkHeader: anchor.hunkHeader,
      repository: anchor.repository,
      revision: anchor.revision,
      anchor,
    });
  }

  // Line comment buttons sit outside the tab order; arrows move between them and the hunk controls.
  #moveCommentFocus(event) {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    let current = event.target?.closest?.('.sn-source-diff-comment-btn, .sn-source-diff-hunk-btn[data-action="comment"]');
    if (!current) return;
    let targets = [...this.querySelectorAll('.sn-source-diff-comment-btn, .sn-source-diff-hunk-btn[data-action="comment"]')];
    let next = targets[targets.indexOf(current) + (event.key === 'ArrowDown' ? 1 : -1)];
    if (!next) return;
    event.preventDefault();
    next.focus();
  }

  #mountEngine(engine) {
    let container = this.querySelector('.sn-source-diff-engine');
    return engine.mountDiff(container, {
      diff: this.#diffData,
      layout: this.$.layout,
      commentable: this.commentsEnabled,
      labels: {
        comment: this.getAttribute('engine-comment-label') || '',
        original: this.getAttribute('engine-original-label') || '',
        modified: this.getAttribute('engine-modified-label') || '',
      },
      phrases: this.enginePhrases || {},
      onCommentRequest: (request) => this.#requestComment(request),
    });
  }

  #syncEngineState(state) {
    this.setAttribute('engine-state', state);
    let [attribute, key] = ENGINE_NOTE[state] || [];
    this.$.engineNote = attribute ? this.getAttribute(attribute) || translate(key) : '';
    if (state === SOURCE_ENGINE_STATES.ready && this.#diffData) {
      this.#engine.handle.setDiff(this.#diffData);
      this.toggleAttribute('engine-active', true);
      this.$.diffHtml = '';
    }
  }

  #render() {
    ensureMaterialSymbols([
      'splitscreen',
      'view_headline',
      'check_circle',
      'cancel',
      'add_comment',
      'check',
      'close',
      'rate_review',
    ]);

    if (!this.#diffData || this.#diffData.hunks.length === 0) {
      this.toggleAttribute('engine-active', false);
      this.$.diffHtml = `<div class="sn-source-diff-empty">${escapeHtml(translate('sourceDiff.empty'))}</div>`;
      return;
    }

    if (this.#engine.handle) {
      this.toggleAttribute('engine-active', true);
      this.$.diffHtml = '';
      return;
    }

    this.$.diffHtml = renderDiffTable({
      diff: this.#diffData,
      layout: this.$.layout,
      reviewActions: !this.$.readonly,
      commentable: this.commentsEnabled,
      text: translate,
    });
    this.#engine.request();
  }
}

SourceDiff.template = template;
SourceDiff.rootStyles = css;
SourceDiff.reg('sn-source-diff');

export default SourceDiff;
