import { Compartment, EditorSelection, EditorState } from '@codemirror/state';
import { EditorView, lineNumbers } from '@codemirror/view';
import { MergeView, unifiedMergeView } from '@codemirror/merge';
import {
  SOURCE_DIFF_LAYOUTS,
  createDiffDocuments,
  findDiffHunk,
  listDiffChunks,
  normalizeEngineDiff,
  normalizeLineRange,
} from './contract.js';
import { commentGutter, hunkHeaders, readOnlyBase } from './codemirror-extensions.js';
import { loadLanguageSupport } from './codemirror-languages.js';

/**
 * Documents and line maps for one diff: the full texts when the host has them, otherwise the hunks joined, with
 * every document line mapped to its real line number.
 * @param {any} diff normalized engine diff
 */
function diffModel(diff) {
  if (diff.originalText != null && diff.modifiedText != null) {
    return {
      full: true,
      original: diff.originalText,
      modified: diff.modifiedText,
      realLine: (side, docLine) => docLine,
      starts: listDiffChunks(diff).map((chunk) => ({
        header: chunk.header,
        original: chunk.originalStart || 1,
        modified: chunk.modifiedStart || 1,
      })),
    };
  }
  let documents = createDiffDocuments(diff);
  let maps = {
    original: documents.originalLines,
    modified: documents.modifiedLines,
  };
  return {
    full: false,
    original: documents.original,
    modified: documents.modified,
    realLine: (side, docLine) => maps[side][docLine - 1] ?? null,
    starts: documents.hunkStarts.map((start) => ({
      header: start.header,
      original: start.originalLine,
      modified: start.modifiedLine,
    })),
  };
}

/**
 * @param {HTMLElement} container
 * @param {object} options
 */
export function mountCodeMirrorDiff(container, options = {}) {
  let diff = normalizeEngineDiff(options.diff);
  let layout = SOURCE_DIFF_LAYOUTS.includes(options.layout) ? options.layout : 'unified';
  let labels = options.labels || {};
  let model = diffModel(diff);
  let language = new Compartment();
  let support = [];
  let languageRequest = 0;
  let merge = null;
  let unified = null;

  let views = () => (unified ? [
    [
      'modified',
      unified,
    ],
  ] : [
    [
      'original',
      merge.a,
    ],
    [
      'modified',
      merge.b,
    ],
  ]);

  let request = (side, startLine, endLine = startLine) => {
    let range = normalizeLineRange({
      startLine,
      endLine,
    });
    if (!range) return null;
    let hunk = findDiffHunk(diff, side, range.startLine);
    let payload = {
      side,
      ...range,
      hunkIndex: hunk?.hunkIndex ?? null,
      hunkHeader: hunk?.hunkHeader || '',
    };
    options.onCommentRequest?.(payload);
    return payload;
  };

  let requestFromView = (side, view) => {
    let selection = view.state.selection.main;
    let first = model.realLine(side, view.state.doc.lineAt(selection.from).number);
    let last = model.realLine(side, view.state.doc.lineAt(selection.to).number);
    return request(side, first, last || first);
  };

  let sideExtensions = (side) => [
    lineNumbers({
      formatNumber: (docLine) => String(model.realLine(side, docLine) ?? ''),
    }),
    ...(options.commentable ? [
      commentGutter((view, docLine) => {
        view.dispatch({
          selection: EditorSelection.cursor(view.state.doc.line(docLine).from),
        });
        requestFromView(side, view);
      }, labels.comment),
    ] : []),
    readOnlyBase({
      phrases: options.phrases,
      contentLabel: side === 'original' ? labels.original : labels.modified,
      commentKey: options.commentKey,
      onCommentKey: options.commentable ? (view) => {
        requestFromView(side, view);
        return true;
      } : null,
    }),
    hunkHeaders(model.full ? [] : model.starts.map((start) => ({
      header: start.header,
      line: start[side],
    }))),
    language.of(support),
  ];

  let collapse = model.full ? {
    margin: 3,
    minSize: 6,
  } : undefined;

  let build = () => {
    container.replaceChildren();
    if (layout === 'side-by-side') {
      merge = new MergeView({
        parent: container,
        a: {
          doc: model.original,
          extensions: sideExtensions('original'),
        },
        b: {
          doc: model.modified,
          extensions: sideExtensions('modified'),
        },
        gutter: true,
        highlightChanges: true,
        collapseUnchanged: collapse,
      });
      unified = null;
      return;
    }
    unified = new EditorView({
      parent: container,
      state: EditorState.create({
        doc: model.modified,
        extensions: [
          ...sideExtensions('modified'),
          unifiedMergeView({
            original: model.original,
            mergeControls: false,
            highlightChanges: true,
            gutter: true,
            collapseUnchanged: collapse,
          }),
        ],
      }),
    });
    merge = null;
  };

  let destroy = () => {
    merge?.destroy();
    unified?.destroy();
    merge = null;
    unified = null;
  };

  let applyLanguage = () => {
    let requestId = ++languageRequest;
    let languageId = options.language || diff.path.split('.').pop();
    loadLanguageSupport(languageId).then((loaded) => {
      if (requestId !== languageRequest) return;
      support = loaded;
      for (let [, view] of views()) {
        view.dispatch({
          effects: language.reconfigure(support),
        });
      }
    });
  };

  build();
  applyLanguage();

  return {
    setDiff(value) {
      diff = normalizeEngineDiff(value);
      model = diffModel(diff);
      collapse = model.full ? {
        margin: 3,
        minSize: 6,
      } : undefined;
      destroy();
      build();
      applyLanguage();
    },
    getLayout: () => layout,
    setLayout(value) {
      if (!SOURCE_DIFF_LAYOUTS.includes(value) || value === layout) return layout;
      layout = value;
      destroy();
      build();
      return layout;
    },
    getChunks: () => listDiffChunks(diff),
    revealChunk(index) {
      let start = model.starts[index];
      if (!start) return false;
      for (let [side, view] of views()) {
        let line = view.state.doc.line(Math.min(start[side], view.state.doc.lines));
        view.dispatch({
          selection: EditorSelection.cursor(line.from),
          effects: EditorView.scrollIntoView(line.from, {
            y: 'start',
            yMargin: 24,
          }),
        });
      }
      return true;
    },
    requestComment(value = {}) {
      let side = value.side === 'original' ? 'original' : 'modified';
      if (value.startLine != null) return request(side, value.startLine, value.endLine ?? value.startLine);
      let entry = views().find(([name]) => name === side) || views()[0];
      return requestFromView(entry[0], entry[1]);
    },
    focus: () => views().at(-1)[1].focus(),
    dispose() {
      languageRequest++;
      destroy();
      container.replaceChildren();
    },
  };
}
