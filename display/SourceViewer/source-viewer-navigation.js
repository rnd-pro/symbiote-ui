// Navigation requests of a source-viewer: F12 asks for the definition of the symbol at the caret, Shift+F12 for its
// references, and Cmd or Ctrl+click for the definition of the symbol under the pointer. The viewer only names the
// symbol and its position; the host resolves it.
import { SOURCE_ENGINE_EVENTS } from '../source-engine/contract.js';

function caretAtPoint(doc, point) {
  if (typeof doc.caretPositionFromPoint === 'function') {
    let position = doc.caretPositionFromPoint(point.x, point.y);
    return position ? {
      node: position.offsetNode,
      offset: position.offset,
    } : null;
  }
  let range = doc.caretRangeFromPoint?.(point.x, point.y);
  return range ? {
    node: range.startContainer,
    offset: range.startOffset,
  } : null;
}

function selectionCaret(doc) {
  let selection = doc.getSelection?.();
  if (!selection?.rangeCount || !selection.focusNode) return null;
  return {
    node: selection.focusNode,
    offset: selection.focusOffset,
  };
}

/**
 * The line and column of the basic viewer's caret, or of a point over its text.
 * @param {Element | null} codeBlock
 * @param {{ x: number, y: number }} [point] client coordinates
 * @returns {{ line: number, column: number, text: string } | null}
 */
export function basicPositionAt(codeBlock, point) {
  let code = codeBlock?.querySelector('.cb-pre code');
  if (!code) return null;
  let doc = code.ownerDocument;
  let caret = point ? caretAtPoint(doc, point) : selectionCaret(doc);
  if (!caret || !code.contains(caret.node)) return null;
  let range = doc.createRange();
  range.setStart(code, 0);
  range.setEnd(caret.node, caret.offset);
  let before = range.toString().split('\n');
  let line = before.length;
  return {
    line,
    column: before[line - 1].length + 1,
    text: (code.textContent || '').split('\n')[line - 1] || '',
  };
}

/**
 * @param {HTMLElement & { navigationRequest: (kind: string, point?: { x: number, y: number }) => any }} viewer
 * @returns {() => void} removes the listeners
 */
export function installSourceNavigation(viewer) {
  let request = (kind, point) => {
    let detail = viewer.navigationRequest(kind, point);
    if (!detail) return false;
    viewer.dispatchEvent(new CustomEvent(SOURCE_ENGINE_EVENTS.navigate, {
      bubbles: true,
      composed: true,
      detail,
    }));
    return true;
  };
  let onKeydown = (event) => {
    if (event.key !== 'F12' || event.altKey || event.ctrlKey || event.metaKey) return;
    if (request(event.shiftKey ? 'references' : 'definition')) event.preventDefault();
  };
  let onClick = (event) => {
    if (!(event.metaKey || event.ctrlKey) || event.button !== 0) return;
    if (!event.target?.closest?.('.cb-pre, .sv-engine')) return;
    if (request('definition', {
      x: event.clientX,
      y: event.clientY,
    })) event.preventDefault();
  };
  viewer.addEventListener('keydown', onKeydown);
  viewer.addEventListener('click', onClick);
  return () => {
    viewer.removeEventListener('keydown', onKeydown);
    viewer.removeEventListener('click', onClick);
  };
}
