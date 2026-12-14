// A source engine for consumers' tests: plain DOM, no layout or measurement, every call recorded.
import {
  SOURCE_DIFF_LAYOUTS,
  SOURCE_ENGINE_CONTRACT_VERSION,
  createDiffDocuments,
  findDiffHunk,
  listDiffChunks,
  normalizeEngineDiff,
  normalizeLineRange,
  normalizeSourceDecorations,
  normalizeSourceDocument,
} from './contract.js';

function renderLines(container, text) {
  let pre = container.ownerDocument.createElement('pre');
  pre.setAttribute('data-source-engine', 'test-double');
  pre.textContent = text;
  container.replaceChildren(pre);
  return pre;
}

/**
 * @param {{ id?: string }} [options]
 */
export function createTestSourceEngine(options = {}) {
  let calls = [];
  let record = (name, args) => calls.push({
    name,
    args,
  });

  return {
    id: options.id || 'test-double',
    contract: SOURCE_ENGINE_CONTRACT_VERSION,
    calls,

    mountView(container, viewOptions = {}) {
      record('mountView', [viewOptions]);
      let document = normalizeSourceDocument(viewOptions.document);
      let selection = {
        startLine: 1,
        endLine: 1,
      };
      let column = 1;
      let decorations = [];
      let pre = renderLines(container, document.text);
      let lines = () => document.text.split('\n');
      let lineCount = () => Math.max(1, lines().length);
      return {
        setDocument(value) {
          record('setDocument', [value]);
          document = normalizeSourceDocument(value);
          pre = renderLines(container, document.text);
          selection = {
            startLine: 1,
            endLine: 1,
          };
          column = 1;
        },
        getDocument: () => ({
          ...document,
        }),
        isReadOnly: () => true,
        revealLine(line) {
          record('revealLine', [line]);
          let target = Math.min(Math.max(1, Math.trunc(Number(line)) || 1), lineCount());
          selection = {
            startLine: target,
            endLine: target,
          };
          column = 1;
          return target;
        },
        setSelection(range) {
          let next = normalizeLineRange(range);
          if (next) {
            selection = {
              startLine: Math.min(next.startLine, lineCount()),
              endLine: Math.min(next.endLine, lineCount()),
            };
            column = Math.max(1, Math.trunc(Number(range.column)) || 1);
          }
          viewOptions.onSelectionChange?.({
            ...selection,
          });
          return {
            ...selection,
          };
        },
        getSelection: () => ({
          ...selection,
        }),
        setDecorations(list) {
          decorations = normalizeSourceDecorations(list);
          return decorations.length;
        },
        getDecorations: () => decorations.slice(),
        // No layout here: a pointer position is unknown; without one the position is the selection head.
        positionAt(point) {
          if (point) return null;
          return {
            line: selection.endLine,
            column,
            text: lines()[selection.endLine - 1] || '',
          };
        },
        requestComment() {
          let request = {
            side: 'modified',
            ...selection,
          };
          viewOptions.onCommentRequest?.(request);
          return request;
        },
        focus: () => pre.focus?.(),
        dispose() {
          record('disposeView', []);
          container.replaceChildren();
        },
      };
    },

    mountDiff(container, diffOptions = {}) {
      record('mountDiff', [diffOptions]);
      let diff = normalizeEngineDiff(diffOptions.diff);
      let layout = SOURCE_DIFF_LAYOUTS.includes(diffOptions.layout) ? diffOptions.layout : 'unified';
      let render = () => renderLines(container, createDiffDocuments(diff).modified);
      let pre = render();
      return {
        setDiff(value) {
          record('setDiff', [value]);
          diff = normalizeEngineDiff(value);
          pre = render();
        },
        getLayout: () => layout,
        setLayout(value) {
          if (SOURCE_DIFF_LAYOUTS.includes(value)) layout = value;
          return layout;
        },
        getChunks: () => listDiffChunks(diff),
        revealChunk: (index) => Number.isInteger(index) && index >= 0 && index < diff.hunks.length,
        requestComment(request = {}) {
          let side = request.side === 'original' ? 'original' : 'modified';
          let range = normalizeLineRange(request);
          if (!range) return null;
          let hunk = findDiffHunk(diff, side, range.startLine);
          let payload = {
            side,
            ...range,
            hunkIndex: hunk?.hunkIndex ?? null,
            hunkHeader: hunk?.hunkHeader || '',
          };
          diffOptions.onCommentRequest?.(payload);
          return payload;
        },
        focus: () => pre.focus?.(),
        dispose() {
          record('disposeDiff', []);
          container.replaceChildren();
        },
      };
    },
  };
}

/**
 * A loader that fails like a blocked engine bundle.
 * @param {string} [message]
 */
export function createFailingSourceEngineLoad(message = 'engine bundle blocked') {
  return () => Promise.reject(new Error(message));
}
