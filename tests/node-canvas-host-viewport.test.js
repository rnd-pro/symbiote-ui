import { acquireCurrentTestFileLock } from './test-lock.js';
await acquireCurrentTestFileLock(import.meta.url);

import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createGraph,
  installDom,
  settle,
  teardownDom,
} from './helpers/node-canvas-dom.js';

async function createCanvas() {
  let editor = await createGraph();
  let canvas = document.createElement('node-canvas');
  document.body.append(canvas);
  await settle();
  canvas.setEditor(editor);
  canvas.setNodePosition('a', 0, 0);
  canvas.setNodePosition('b', 300, 0);
  canvas.setNodePosition('c', 600, 0);
  return canvas;
}

test('setViewport applies a host viewport and stops the automatic refit', async () => {
  installDom();
  try {
    let canvas = await createCanvas();
    canvas._autoFit.arm({ minZoom: 0.5 });
    assert.equal(canvas.setViewport({ zoom: 0.9, panX: -40, panY: 12 }), true);
    assert.deepEqual([canvas.$.zoom, canvas.$.panX, canvas.$.panY], [0.9, -40, 12]);
    assert.equal(canvas._autoFit.armed, false);
    assert.equal(canvas.setViewport({ zoom: 0, panX: 0, panY: 0 }), false);
    assert.equal(canvas.$.zoom, 0.9);
  } finally {
    teardownDom();
  }
});

test('focusNeighborhood fits the node with its connected neighbours and selects it', async () => {
  installDom();
  try {
    let canvas = await createCanvas();
    let flown = null;
    canvas.flyToNodes = (ids, options) => {
      flown = { ids, options };
      return true;
    };
    canvas.focusNeighborhood('b', { limit: 1, padding: 40 });
    assert.deepEqual(flown.ids.slice(0, 1), ['b']);
    assert.equal(flown.ids.length, 2);
    assert.deepEqual(flown.options, { select: 'b', padding: 40 });
  } finally {
    teardownDom();
  }
});

test('edge-filter reaches the connection renderer and selection marks the host', async () => {
  installDom();
  try {
    let canvas = await createCanvas();
    let filters = [];
    let renderer = canvas._connRenderer;
    canvas._connRenderer = {
      setConnectionFilter: (value) => filters.push(value),
    };
    canvas.setAttribute('edge-filter', 'selection');
    canvas.removeAttribute('edge-filter');
    canvas._connRenderer = renderer;
    assert.deepEqual(filters, ['selection', null]);

    canvas.selectNode('b');
    await settle();
    assert.equal(canvas.hasAttribute('data-node-selection'), true);
    assert.equal(canvas.querySelector('graph-node[node-id="a"]').hasAttribute('data-neighbor-focused'), true);
  } finally {
    teardownDom();
  }
});
