import assert from 'node:assert/strict';
import test from 'node:test';
import {
  cascadeThemeControlValue,
  cascadeThemeStateValueFromControl,
} from '../themes/cascade-theme-controls.js';

test('the brightness slider is brighter to the right in both modes', () => {
  // Light mode stores the distance from white, so the slider shows the inverse.
  assert.equal(cascadeThemeControlValue('brightness', { mode: 'light', brightness: 18 }), 82);
  assert.equal(cascadeThemeStateValueFromControl('brightness', 82, { mode: 'light' }), 18);
  assert.equal(cascadeThemeControlValue('brightness', { mode: 'dark', brightness: 18 }), 18);
  assert.equal(cascadeThemeStateValueFromControl('brightness', 18, { mode: 'dark' }), 18);
  // Other controls are never inverted.
  assert.equal(cascadeThemeControlValue('contrast', { mode: 'light', contrast: 30 }), 30);
  assert.equal(cascadeThemeStateValueFromControl('contrast', 30, { mode: 'light' }), 30);
});
