import { EditorView } from '@codemirror/view';
import { HighlightStyle, defaultHighlightStyle, syntaxHighlighting } from '@codemirror/language';

// The default style's colours name its tag groups; each group takes the matching --sn-syntax-* token, so a theme or
// palette switch recolours the editor through CSS alone. Unknown colours (a later CodeMirror release) stay as they are.
const SYNTAX_TOKEN_BY_DEFAULT_COLOR = Object.freeze({
  '#708': 'var(--sn-syntax-keyword)',
  '#219': 'var(--sn-syntax-literal)',
  '#164': 'var(--sn-syntax-number)',
  '#a11': 'var(--sn-syntax-string)',
  '#e40': 'var(--sn-syntax-string)',
  '#00f': 'var(--sn-syntax-function)',
  '#30a': 'var(--sn-sys-on-surface)',
  '#085': 'var(--sn-syntax-builtin)',
  '#167': 'var(--sn-syntax-builtin)',
  '#256': 'var(--sn-syntax-builtin)',
  '#00c': 'var(--sn-syntax-property)',
  '#940': 'var(--sn-syntax-comment)',
  '#f00': 'var(--sn-sys-danger)',
  '#404740': 'var(--sn-syntax-doc)',
});

export const sourceHighlightStyle = HighlightStyle.define(defaultHighlightStyle.specs.map((spec) => ({
  ...spec,
  ...(spec.color ? {
    color: SYNTAX_TOKEN_BY_DEFAULT_COLOR[spec.color] || spec.color,
  } : {}),
})));

let codeFont = "var(--sn-code-font-family, 'SF Mono', 'Fira Code', 'Cascadia Code', monospace)";
let subtleOutline = 'var(--sn-sys-outline-subtle, var(--sn-sys-outline))';

let mix = (color, amount, base = 'transparent') => `color-mix(in oklch, ${color} ${amount}, ${base})`;

export const sourceEditorTheme = EditorView.theme({
  '&': {
    height: '100%',
    color: 'var(--sn-sys-on-surface)',
    backgroundColor: 'var(--sn-source-editor-bg, var(--sn-sys-surface))',
    fontSize: 'var(--sn-code-font-size, 12px)',
  },
  '&.cm-focused': {
    outline: 'none',
  },
  '.cm-scroller': {
    fontFamily: codeFont,
    lineHeight: '1.6',
  },
  '.cm-content': {
    caretColor: 'var(--sn-sys-accent)',
  },
  '.cm-cursor, .cm-dropCursor': {
    borderLeftColor: 'var(--sn-sys-accent)',
  },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground': {
    backgroundColor: mix('var(--sn-sys-accent)', '28%'),
  },
  '.cm-gutters': {
    backgroundColor: 'var(--sn-code-gutter-bg, var(--sn-source-editor-bg, var(--sn-sys-surface)))',
    color: `var(--sn-code-gutter-color, ${mix('var(--sn-sys-on-surface-dim)', '64%', 'var(--sn-sys-surface)')})`,
    borderRight: `1px solid ${subtleOutline}`,
  },
  '.cm-activeLine': {
    backgroundColor: mix('var(--sn-sys-accent)', '6%'),
  },
  '.cm-activeLineGutter': {
    backgroundColor: mix('var(--sn-sys-accent)', '10%'),
    color: 'var(--sn-sys-on-surface)',
  },
  '.cm-selectionMatch': {
    backgroundColor: mix('var(--sn-sys-accent)', '16%'),
  },
  '.cm-searchMatch': {
    backgroundColor: mix('var(--sn-sys-warning)', '30%'),
    outline: `1px solid ${mix('var(--sn-sys-warning)', '60%')}`,
  },
  '.cm-searchMatch.cm-searchMatch-selected': {
    backgroundColor: mix('var(--sn-sys-accent)', '36%'),
  },
  '&.cm-focused .cm-matchingBracket': {
    backgroundColor: mix('var(--sn-sys-accent)', '22%'),
    outline: `1px solid ${mix('var(--sn-sys-accent)', '50%')}`,
  },
  '.cm-foldPlaceholder': {
    backgroundColor: 'var(--sn-sys-surface-raised)',
    border: `1px solid ${subtleOutline}`,
    color: 'var(--sn-sys-on-surface-dim)',
  },
  '.cm-panels': {
    backgroundColor: 'var(--sn-sys-surface-raised)',
    color: 'var(--sn-sys-on-surface)',
  },
  '.cm-panels.cm-panels-top': {
    borderBottom: `1px solid ${subtleOutline}`,
  },
  '.cm-panel input, .cm-panel button, .cm-panel label': {
    font: 'inherit',
    fontSize: 'var(--sn-text-sm)',
    color: 'inherit',
  },
  '.cm-textfield': {
    backgroundColor: 'var(--sn-sys-surface)',
    border: `1px solid ${subtleOutline}`,
    borderRadius: 'var(--sn-radius-sm)',
  },
  '.cm-button': {
    backgroundImage: 'none',
    backgroundColor: 'var(--sn-sys-surface)',
    border: `1px solid ${subtleOutline}`,
    borderRadius: 'var(--sn-radius-sm)',
  },
  '.cm-tooltip': {
    backgroundColor: 'var(--sn-sys-surface-overlay)',
    border: `1px solid ${subtleOutline}`,
    color: 'var(--sn-sys-on-surface)',
  },
  '.cm-sn-diagnostic-error': {
    backgroundColor: mix('var(--sn-sys-danger)', '12%'),
  },
  '.cm-sn-diagnostic-warning': {
    backgroundColor: mix('var(--sn-sys-warning)', '12%'),
  },
  '.cm-sn-diagnostic-info, .cm-sn-diagnostic-hint': {
    backgroundColor: mix('var(--sn-sys-info, var(--sn-sys-accent))', '10%'),
  },
  '.cm-sn-comment-line': {
    boxShadow: 'inset 2px 0 0 var(--sn-sys-accent)',
  },
  '.cm-sn-outdated-comment-line': {
    boxShadow: 'inset 2px 0 0 var(--sn-sys-on-surface-faint, var(--sn-sys-on-surface-dim))',
  },
  '.cm-sn-comment-gutter .cm-gutterElement': {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '1.2em',
    cursor: 'pointer',
    color: 'var(--sn-sys-accent)',
    opacity: '0',
  },
  '.cm-sn-comment-gutter .cm-gutterElement:hover, .cm-activeLineGutter.cm-gutterElement': {
    opacity: '1',
  },
  '.cm-sn-hunk-header': {
    padding: 'var(--sn-step-2) var(--sn-step-6)',
    borderBlock: `1px solid ${subtleOutline}`,
    backgroundColor: mix('var(--sn-sys-accent)', '10%'),
    color: 'var(--sn-sys-accent)',
    fontFamily: codeFont,
    whiteSpace: 'pre',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  },
  '.cm-changedLine, &.cm-merge-b .cm-changedLine, .cm-insertedLine': {
    backgroundColor: mix('var(--sn-sys-success)', '14%'),
  },
  '&.cm-merge-a .cm-changedLine, .cm-deletedChunk, .cm-deletedLine': {
    backgroundColor: mix('var(--sn-sys-danger)', '14%'),
  },
  '.cm-changedText, &.cm-merge-b .cm-changedText, .cm-insertedLine .cm-changedText': {
    background: mix('var(--sn-sys-success)', '34%'),
  },
  '&.cm-merge-a .cm-changedText, .cm-deletedChunk .cm-deletedText, .cm-deletedLine .cm-changedText': {
    background: mix('var(--sn-sys-danger)', '34%'),
  },
  '.cm-changeGutter': {
    width: '3px',
    paddingLeft: '0',
  },
  '.cm-changedLineGutter, &.cm-merge-b .cm-changedLineGutter': {
    background: 'var(--sn-sys-success)',
  },
  '&.cm-merge-a .cm-changedLineGutter, .cm-deletedLineGutter': {
    background: 'var(--sn-sys-danger)',
  },
  '.cm-collapsedLines': {
    backgroundColor: 'var(--sn-sys-surface-raised)',
    color: 'var(--sn-sys-on-surface-dim)',
  },
});

export const sourceSyntaxHighlighting = syntaxHighlighting(sourceHighlightStyle);
