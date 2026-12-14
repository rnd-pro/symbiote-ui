/**
 * Names an icon button with host text: its title and accessible name. Without text both are removed, so the button
 * carries no leftover label of an earlier host text.
 * @param {Element | null | undefined} button
 * @param {string} [label]
 */
export function setControlLabel(button, label = '') {
  if (!button) return;
  if (label) {
    button.setAttribute('title', label);
    button.setAttribute('aria-label', label);
  } else {
    button.removeAttribute('title');
    button.removeAttribute('aria-label');
  }
}
