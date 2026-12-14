import { EditorState, RangeSetBuilder, StateEffect, StateField } from '@codemirror/state';
import {
  Decoration,
  EditorView,
  GutterMarker,
  WidgetType,
  drawSelection,
  gutter,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
} from '@codemirror/view';
import { bracketMatching, foldGutter, foldKeymap } from '@codemirror/language';
import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search';
import { defaultKeymap } from '@codemirror/commands';
import { sourceEditorTheme, sourceSyntaxHighlighting } from './codemirror-theme.js';

export const DEFAULT_COMMENT_KEY = 'Mod-Alt-c';

export const setLineDecorations = StateEffect.define();

const LINE_CLASS_BY_KIND = Object.freeze({
  comment: 'cm-sn-comment-line',
  'outdated-comment': 'cm-sn-outdated-comment-line',
  change: 'cm-sn-change-line',
  match: 'cm-sn-match-line',
});

function buildLineDecorations(state, list) {
  let builder = new RangeSetBuilder();
  let byLine = new Map();
  for (let item of list) {
    let last = Math.min(item.endLine, state.doc.lines);
    for (let number = item.startLine; number <= last; number++) {
      let entry = byLine.get(number) || {
        classes: new Set(),
        titles: [],
      };
      entry.classes.add(item.kind === 'diagnostic' ? `cm-sn-diagnostic-${item.severity}` : LINE_CLASS_BY_KIND[item.kind]);
      if (item.message) entry.titles.push(item.message);
      byLine.set(number, entry);
    }
  }
  for (let number of [...byLine.keys()].sort((a, b) => a - b)) {
    let entry = byLine.get(number);
    builder.add(state.doc.line(number).from, state.doc.line(number).from, Decoration.line({
      class: [...entry.classes].join(' '),
      attributes: entry.titles.length ? {
        title: entry.titles.join('\n'),
      } : {},
    }));
  }
  return builder.finish();
}

export const lineDecorationField = StateField.define({
  create: () => Decoration.none,
  update(value, transaction) {
    let next = value.map(transaction.changes);
    for (let effect of transaction.effects) {
      if (effect.is(setLineDecorations)) next = buildLineDecorations(transaction.state, effect.value);
    }
    return next;
  },
  provide: (field) => EditorView.decorations.from(field),
});

class CommentMarker extends GutterMarker {
  constructor(label) {
    super();
    this.label = label;
  }

  eq(other) {
    return other.label === this.label;
  }

  toDOM() {
    let element = document.createElement('span');
    element.textContent = '+';
    element.setAttribute('aria-hidden', 'true');
    if (this.label) element.title = this.label;
    return element;
  }
}

/**
 * A narrow gutter whose marker requests a comment on its line; the keyboard path is the comment command.
 * @param {(view: EditorView, docLine: number) => void} onRequest
 * @param {string} label host text for the marker title
 */
export function commentGutter(onRequest, label) {
  let marker = new CommentMarker(label);
  return gutter({
    class: 'cm-sn-comment-gutter',
    lineMarker: () => marker,
    initialSpacer: () => marker,
    domEventHandlers: {
      mousedown(view, block) {
        onRequest(view, view.state.doc.lineAt(block.from).number);
        return true;
      },
    },
  });
}

export class HunkHeaderWidget extends WidgetType {
  constructor(text) {
    super();
    this.text = text;
  }

  eq(other) {
    return other.text === this.text;
  }

  toDOM() {
    let element = document.createElement('div');
    element.className = 'cm-sn-hunk-header';
    element.textContent = this.text;
    return element;
  }
}

/**
 * Block headers above the first line of each hunk.
 * @param {Array<{ line: number, header: string }>} starts document lines (1-based) where hunks begin
 */
export function hunkHeaders(starts) {
  return StateField.define({
    create(state) {
      let builder = new RangeSetBuilder();
      for (let start of starts) {
        if (!start.header || start.line > state.doc.lines) continue;
        let from = state.doc.line(start.line).from;
        builder.add(from, from, Decoration.widget({
          widget: new HunkHeaderWidget(start.header),
          block: true,
          side: -1,
        }));
      }
      return builder.finish();
    },
    update: (value, transaction) => value.map(transaction.changes),
    provide: (field) => EditorView.decorations.from(field),
  });
}

/**
 * The read-only base every view and diff side shares.
 * @param {object} options
 * @param {Record<string, string>} [options.phrases] host translations of the engine's own interface text
 * @param {string} [options.contentLabel] accessible name of the text area
 * @param {(view: EditorView) => boolean} [options.onCommentKey]
 * @param {string} [options.commentKey]
 */
export function readOnlyBase(options = {}) {
  let commentBinding = options.onCommentKey ? [
    {
      key: options.commentKey || DEFAULT_COMMENT_KEY,
      run: options.onCommentKey,
    },
  ] : [];
  return [
    EditorState.readOnly.of(true),
    EditorState.phrases.of(options.phrases || {}),
    EditorView.contentAttributes.of(options.contentLabel ? {
      'aria-label': options.contentLabel,
    } : {}),
    highlightActiveLineGutter(),
    highlightActiveLine(),
    drawSelection(),
    foldGutter(),
    bracketMatching(),
    highlightSelectionMatches(),
    search({
      top: true,
    }),
    keymap.of([
      ...commentBinding,
      ...searchKeymap,
      ...foldKeymap,
      ...defaultKeymap,
    ]),
    lineDecorationField,
    sourceEditorTheme,
    sourceSyntaxHighlighting,
  ];
}

