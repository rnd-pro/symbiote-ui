import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ReadableLabels, resolveLabelZoomScale } from '../canvas/ReadableLabels.js';

test('label zoom scale keeps labels at the requested on-screen size', () => {
  assert.equal(resolveLabelZoomScale({ zoom: 1, labelPx: 12.7, minPx: 11.5 }), 1);
  assert.equal(resolveLabelZoomScale({ zoom: 0.7, labelPx: 12.7, minPx: 11.5 }), 1.294);
  assert.equal(resolveLabelZoomScale({ zoom: 0.1, labelPx: 12.7, minPx: 11.5 }), 3, 'capped');
  assert.equal(resolveLabelZoomScale({ zoom: 0, labelPx: 12.7, minPx: 11.5 }), 1);
  assert.equal(resolveLabelZoomScale({ zoom: 0.5, labelPx: 0, minPx: 11.5 }), 1, 'no measured label yet');
});

function createCanvas(attributes = {}) {
  let style = new Map();
  let flags = new Set();
  return {
    $: { zoom: 0.7 },
    style: {
      setProperty: (name, value) => style.set(name, value),
      removeProperty: (name) => style.delete(name),
    },
    styleMap: style,
    flags,
    getAttribute: (name) => attributes[name] ?? null,
    toggleAttribute: (name, on) => (on ? flags.add(name) : flags.delete(name)),
    querySelector: () => ({}),
  };
}

test('readable labels publish the scale only when the host asks for a label size', () => {
  let previous = globalThis.getComputedStyle;
  globalThis.getComputedStyle = () => ({ fontSize: '12.7px' });
  try {
    let plain = createCanvas();
    new ReadableLabels(plain).update();
    assert.equal(plain.styleMap.size, 0);
    assert.equal(plain.flags.has('data-label-scaled'), false);

    let host = createCanvas({ 'label-min-px': '11.5' });
    let labels = new ReadableLabels(host);
    labels.update();
    assert.equal(host.styleMap.get('--sn-node-label-zoom-scale'), '1.294');
    assert.equal(host.flags.has('data-label-scaled'), true);
    labels.update(1.2);
    assert.equal(host.styleMap.has('--sn-node-label-zoom-scale'), false);
    assert.equal(host.flags.has('data-label-scaled'), false);
  } finally {
    globalThis.getComputedStyle = previous;
  }
});
