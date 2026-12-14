import { acquireCurrentTestFileLock } from './test-lock.js';
await acquireCurrentTestFileLock(import.meta.url);

import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  installDom,
  settle,
  teardownDom,
} from './helpers/node-canvas-dom.js';
import { escapeHtml } from '../display/markdown-formatter.js';

installDom();
await import('../control/Slider/Slider.js');

/**
 * A stand-in for `<input type="range">`: like the browser, it clamps the value to the bounds it has when the
 * value is written.
 */
class ClampingRangeInput {
  min = '0';
  max = '100';
  step = '1';
  #value = '50';
  disabled = false;

  get value() {
    return this.#value;
  }

  set value(next) {
    let number = Math.min(Number(this.max), Math.max(Number(this.min), Number(next)));
    this.#value = String(number);
  }

  toggleAttribute() {}

  setAttribute() {}

  removeAttribute() {}

  addEventListener() {}

  removeEventListener() {}
}

test('sn-slider keeps a value outside the default 0..100 range of a range input', async () => {
  let slider = document.createElement('sn-slider');
  slider.setAttribute('min', '0');
  slider.setAttribute('max', '1000');
  slider.setAttribute('value', '600');
  document.body.appendChild(slider);
  await settle();

  let input = new ClampingRangeInput();
  slider.ref.input = input;
  slider._syncInput();

  assert.equal(input.max, '1000');
  assert.equal(input.value, '600');
  teardownDom();
});

test('escapeHtml keeps 0 and false and blanks only null and undefined', () => {
  assert.equal(escapeHtml(0), '0');
  assert.equal(escapeHtml(false), 'false');
  assert.equal(escapeHtml(null), '');
  assert.equal(escapeHtml(undefined), '');
  assert.equal(escapeHtml('<b>"x"</b>'), '&lt;b&gt;&quot;x&quot;&lt;/b&gt;');
});
