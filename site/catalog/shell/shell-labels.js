// English copy of the shell controls for the catalog and the demos; the library components take it as host attributes.
export const SIDEBAR_LABELS = Object.freeze({
  'edit-label': 'Edit sidebar',
  'reset-label': 'Reset all layouts to default',
  'toggle-label': 'Sidebar',
  'visibility-label': 'Show {label}',
  'close-panel-label': 'Close {label}',
});

export const THEME_LABELS = Object.freeze({
  'theme-label': 'Theme',
  'controls-label': 'Theme quick controls',
  'copy-label': 'Copy parameters',
  'reset-label': 'Reset to defaults',
  'open-full-label': 'Open theme layout',
  'close-label': 'Close',
  'mode-label': 'Theme mode',
  'dark-label': 'Dark',
  'light-label': 'Light',
  'variant-label': 'Theme variant',
  'default-label': 'Default',
  'modern-label': 'Modern',
  'classic-label': 'Classic',
  'tab-shape-label': 'Tab shape',
  'frame-label': 'Frame',
  'ear-label': 'Ear',
  'classic-ear-label': 'Classic ear',
  'target-label': 'Theme target',
  'pick-target-label': 'Pick theme target',
  'apply-all-label': 'Apply active theme to all targets',
  'language-label': 'Language',
  'register-label': 'Geometry register',
  'product-label': 'Product',
  'tool-label': 'Tool',
  'spacious-label': 'Spacious',
  'brightness-label': 'Brightness',
  'contrast-label': 'Contrast',
  'chroma-label': 'Saturation',
  'hue-label': 'Hue',
  'pattern-label': 'Pattern',
});

/**
 * @param {Element | null} element
 * @param {Record<string, string>} labels
 */
export function applyLabels(element, labels) {
  for (let [name, value] of Object.entries(labels)) {
    element?.setAttribute(name, value);
  }
}
