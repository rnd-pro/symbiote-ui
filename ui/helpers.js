/**
 * Browser UI helpers without component registration.
 *
 * Node-safe at import time: shared styles, dialogs, host adapters, overlay
 * stacking and positioning, focus and selection helpers.
 */

export { sharedUiStyles } from './shared-styles.js';
export { uiAlert, uiConfirm, uiPrompt } from './dialogs.js';
export {
  bindListItemSelect,
  collapseTree,
  highlightTreePath,
  setTreeItems,
  setupTreePanel,
  showTree,
  showTreePlaceholder,
  syncListItem,
  syncTreeFilter,
} from './host-adapters.js';
export {
  bringOverlayToFront,
  clearOverlayStack,
  layoutOverlayStack,
  measureOverlayStackReserve,
  nextOverlayZIndex,
  resetOverlayStack,
} from './overlay-stack.js';
export { registerDismissableLayer } from './dismissable-layer.js';
export { FocusTrap, getFocusableElements } from './focus-trap.js';
export { positionOverlay } from './overlay-positioner.js';
export { Collection } from './collection.js';
export { setupRovingFocus } from './roving-focus.js';
export { Typeahead } from './typeahead.js';
export {
  CLICK_RIPPLE_CLASS,
  CLICK_RIPPLE_DURATION_MS,
  CLICK_RIPPLE_STYLE_ID,
  ensureClickRippleStyles,
  showClickRipple,
} from './click-ripple.js';
