const SCROLLING_OVERFLOW = new Set(['auto', 'scroll']);

function closestScroller(element) {
  if (typeof getComputedStyle !== 'function') return null;
  for (let node = element.parentElement; node; node = node.parentElement) {
    let style = getComputedStyle(node);
    if (SCROLLING_OVERFLOW.has(style.overflowY) || SCROLLING_OVERFLOW.has(style.overflowX)) return node;
  }
  return null;
}

// The label box can stretch across a sideways-scrolling tree, so the reveal measures the text itself.
function labelTextRight(label) {
  let labelRight = label.getBoundingClientRect().right;
  let range = label.ownerDocument?.createRange?.();
  if (!range) return labelRight;
  range.selectNodeContents(label);
  return Math.min(range.getBoundingClientRect().right, labelRight);
}

/**
 * Brings a tree row into the view of its own scroll container: the row vertically, and its icon and label
 * horizontally, so a deeply indented name stays readable when the tree scrolls sideways. Only that container
 * moves; without one the row falls back to the native nearest scroll.
 *
 * @param {HTMLElement} row
 */
export function revealTreeRow(row) {
  if (!row) return;
  let scroller = closestScroller(row);
  if (!scroller) {
    row.scrollIntoView?.({ block: 'nearest' });
    return;
  }
  let box = scroller.getBoundingClientRect();
  let top = box.top + scroller.clientTop;
  let bottom = top + scroller.clientHeight;
  let left = box.left + scroller.clientLeft;
  let right = left + scroller.clientWidth;

  let rowBox = row.getBoundingClientRect();
  if (rowBox.top < top) scroller.scrollTop -= top - rowBox.top;
  else if (rowBox.bottom > bottom) scroller.scrollTop += Math.min(rowBox.bottom - bottom, rowBox.top - top);

  let label = row.querySelector('.sn-tree-label');
  if (!label) return;
  let icon = row.querySelector('.sn-tree-icon:not([hidden])');
  let start = (icon || label).getBoundingClientRect().left;
  let end = labelTextRight(label);
  if (start < left) scroller.scrollLeft -= left - start;
  else if (end > right) scroller.scrollLeft += Math.min(end - right, start - left);
}

function escapeCssValue(value = '') {
  if (globalThis.CSS?.escape) return globalThis.CSS.escape(String(value));
  return String(value).replaceAll('\\', '\\\\').replaceAll('"', '\\"');
}

/**
 * @param {Element} container
 * @param {string} id
 * @returns {HTMLElement | null}
 */
export function treeRowById(container, id) {
  return container?.querySelector?.(`.sn-tree-row[data-tree-id="${escapeCssValue(id)}"]`) || null;
}

/**
 * Moves keyboard focus to a row without the browser's own scroll jump, then reveals it in its container.
 *
 * @param {HTMLElement} [row]
 */
export function focusTreeRow(row) {
  if (!row) return;
  row.focus({ preventScroll: true });
  revealTreeRow(row);
}

/**
 * Replaces the rendered rows; keyboard focus returns to the row with the same id without moving the view.
 *
 * @param {Element} container
 * @param {Node[]} nodes
 */
export function replaceTreeRows(container, nodes) {
  let focused = container.contains(document.activeElement) ? document.activeElement : null;
  let focusedId = focused?.closest?.('.sn-tree-row')?.dataset.treeId || '';
  container.replaceChildren(...nodes);
  if (focusedId) treeRowById(container, focusedId)?.focus({ preventScroll: true });
}
