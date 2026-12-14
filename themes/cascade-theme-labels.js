/**
 * Host attributes that carry the text of the cascade theme widget and editor controls. The host supplies the
 * copy (labels, accessible names and tooltips); the components bind these attributes and hold no text of their own.
 *
 * - theme-label: trigger text and popover heading.
 * - controls-label: trigger tooltip and popover accessible name.
 * - the action, group and option labels name the buttons of the shared control templates.
 *
 * @module symbiote-ui/themes/cascade-theme-labels
 */

export const CASCADE_THEME_LABEL_ATTRIBUTES = Object.freeze([
  'theme-label',
  'controls-label',
  'copy-label',
  'reset-label',
  'open-full-label',
  'close-label',
  'mode-label',
  'dark-label',
  'light-label',
  'variant-label',
  'default-label',
  'modern-label',
  'classic-label',
  'tab-shape-label',
  'frame-label',
  'ear-label',
  'classic-ear-label',
  'target-label',
  'pick-target-label',
  'apply-all-label',
  'language-label',
  'register-label',
  'product-label',
  'tool-label',
  'spacious-label',
]);

/** Initial state of the label attribute bindings (`@<attribute>`), spread into init$. */
export const CASCADE_THEME_LABEL_STATE = Object.freeze(Object.fromEntries(
  CASCADE_THEME_LABEL_ATTRIBUTES.map((name) => [
    `@${name}`,
    '',
  ]),
));
