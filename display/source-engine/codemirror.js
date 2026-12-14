// CodeMirror 6 implementation of the source engine contract. Read-only: viewing, navigation, find, folding,
// line decorations and comment requests. The CodeMirror packages are optional peers of this subpath; the host
// application declares them and imports this module lazily.
import { Compartment, EditorSelection, EditorState } from '@codemirror/state';
import { EditorView, lineNumbers } from '@codemirror/view';
import {
  SOURCE_ENGINE_CONTRACT_VERSION,
  normalizeLineRange,
  normalizeSourceDecorations,
  normalizeSourceDocument,
} from './contract.js';
import { commentGutter, readOnlyBase, setLineDecorations } from './codemirror-extensions.js';
import { loadLanguageSupport } from './codemirror-languages.js';
import { mountCodeMirrorDiff } from './codemirror-diff.js';

function clampLine(state, line) {
  return Math.min(Math.max(1, Math.trunc(Number(line)) || 1), state.doc.lines);
}

/**
 * @param {EditorState} state
 */
export function selectionLines(state) {
  let range = state.selection.main;
  return {
    startLine: state.doc.lineAt(range.from).number,
    endLine: state.doc.lineAt(range.to).number,
  };
}

/**
 * @param {HTMLElement} container
 * @param {object} options
 */
function mountView(container, options = {}) {
  let document = normalizeSourceDocument(options.document);
  let language = new Compartment();
  let labels = options.labels || {};
  let languageRequest = 0;
  let support = [];
  let view = null;

  let requestComment = () => {
    let request = {
      side: 'modified',
      ...selectionLines(view.state),
    };
    options.onCommentRequest?.(request);
    return request;
  };

  let extensions = () => [
    lineNumbers(),
    ...(options.commentable ? [
      commentGutter((target, line) => {
        target.dispatch({
          selection: EditorSelection.cursor(target.state.doc.line(line).from),
        });
        requestComment();
      }, labels.comment),
    ] : []),
    readOnlyBase({
      phrases: options.phrases,
      contentLabel: labels.content,
      commentKey: options.commentKey,
      onCommentKey: options.commentable ? () => {
        requestComment();
        return true;
      } : null,
    }),
    language.of(support),
    EditorView.updateListener.of((update) => {
      if (update.selectionSet) options.onSelectionChange?.(selectionLines(update.state));
    }),
  ];

  let applyLanguage = () => {
    let request = ++languageRequest;
    loadLanguageSupport(document.language).then((loaded) => {
      if (request !== languageRequest || !view) return;
      support = loaded;
      view.dispatch({
        effects: language.reconfigure(support),
      });
    });
  };

  view = new EditorView({
    parent: container,
    state: EditorState.create({
      doc: document.text,
      extensions: extensions(),
    }),
  });
  applyLanguage();

  let revealLine = (line) => {
    let number = clampLine(view.state, line);
    let target = view.state.doc.line(number);
    view.dispatch({
      selection: EditorSelection.cursor(target.from),
      effects: EditorView.scrollIntoView(target.from, {
        y: 'center',
      }),
    });
    return number;
  };

  return {
    view,
    setDocument(value) {
      let next = normalizeSourceDocument(value);
      let languageChanged = next.language !== document.language;
      document = next;
      if (languageChanged) support = [];
      view.setState(EditorState.create({
        doc: document.text,
        extensions: extensions(),
      }));
      if (languageChanged) applyLanguage();
    },
    getDocument: () => ({
      ...document,
    }),
    isReadOnly: () => view.state.readOnly,
    revealLine,
    setSelection(range) {
      let next = normalizeLineRange(range);
      if (next) {
        let start = view.state.doc.line(clampLine(view.state, next.startLine));
        let end = view.state.doc.line(clampLine(view.state, next.endLine));
        view.dispatch({
          selection: EditorSelection.range(start.from, end.to),
          effects: EditorView.scrollIntoView(start.from, {
            y: 'center',
          }),
        });
      }
      return selectionLines(view.state);
    },
    getSelection: () => selectionLines(view.state),
    positionAt(point) {
      let pos = point ? view.posAtCoords({
        x: point.x,
        y: point.y,
      }) : view.state.selection.main.head;
      if (pos == null) return null;
      let line = view.state.doc.lineAt(pos);
      return {
        line: line.number,
        column: pos - line.from + 1,
        text: line.text,
      };
    },
    setDecorations(list) {
      let decorations = normalizeSourceDecorations(list)
        .filter((item) => item.startLine <= view.state.doc.lines);
      view.dispatch({
        effects: setLineDecorations.of(decorations),
      });
      return decorations.length;
    },
    requestComment,
    focus: () => view.focus(),
    dispose() {
      languageRequest++;
      view.destroy();
      container.replaceChildren();
    },
  };
}

export const codeMirrorSourceEngine = Object.freeze({
  id: 'codemirror',
  contract: SOURCE_ENGINE_CONTRACT_VERSION,
  mountView,
  mountDiff: mountCodeMirrorDiff,
});

export default codeMirrorSourceEngine;
