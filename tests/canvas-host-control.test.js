import { acquireCurrentTestFileLock } from './test-lock.js';
await acquireCurrentTestFileLock(import.meta.url);

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { followLayoutFocus } from '../canvas/LayoutFocusFollow.js';
import { ViewportAutoFit } from '../canvas/ViewportAutoFit.js';
import {
  createGraph,
  installDom,
  settle,
  teardownDom,
} from './helpers/node-canvas-dom.js';

test('a viewport hold defers resize refits until the last hold is released', () => {
  let fits = [];
  let autoFit = new ViewportAutoFit((options) => fits.push(options));
  let originalFrame = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = undefined;
  try {
    autoFit.arm({ minZoom: 0.5 });
    autoFit.handleResize(800, 600);
    assert.equal(fits.length, 1);

    autoFit.hold('tour');
    autoFit.hold('presenter');
    autoFit.handleResize(500, 600);
    assert.equal(fits.length, 1, 'no refit while held');
    autoFit.releaseHold('tour');
    assert.equal(fits.length, 1, 'still held by the presenter');
    autoFit.releaseHold('presenter');
    assert.deepEqual(fits, [
      { minZoom: 0.5 },
      { minZoom: 0.5 },
    ]);

    autoFit.hold('tour');
    autoFit.releaseHold('tour');
    assert.equal(fits.length, 2, 'a hold without a resize does not refit');
  } finally {
    globalThis.requestAnimationFrame = originalFrame;
  }
});

test('followLayoutFocus refocuses on layout ticks until the layout is done or the person takes over', () => {
  let graph = new EventTarget();
  let runs = 0;
  followLayoutFocus(graph, {
    focus: () => runs++,
    intervalMs: 0,
  });
  graph.dispatchEvent(new Event('layout-tick'));
  graph.dispatchEvent(new Event('layout-done'));
  graph.dispatchEvent(new Event('layout-tick'));
  assert.equal(runs, 3, 'initial run, one tick and the final run at layout-done');

  let taken = 0;
  followLayoutFocus(graph, {
    focus: () => taken++,
    intervalMs: 0,
  });
  graph.dispatchEvent(new Event('pointerdown'));
  graph.dispatchEvent(new Event('layout-tick'));
  graph.dispatchEvent(new Event('layout-done'));
  assert.equal(taken, 1);
});

test('node-canvas reports the selection origin and holds the refit for an outside controller', async () => {
  installDom();
  try {
    let editor = await createGraph();
    let canvas = document.createElement('node-canvas');
    document.body.append(canvas);
    await settle();
    canvas.setEditor(editor);
    let sources = [];
    canvas.addEventListener('selection-changed', (event) => sources.push(event.detail.source));
    canvas.selectNode('a');
    canvas._handleNodeClick('b', {
      ctrlKey: false,
      metaKey: false,
    });
    assert.deepEqual(sources, ['api', 'user']);

    canvas._autoFit.arm({ minZoom: 0.5 });
    let release = canvas.holdViewport('tour');
    canvas._viewport.flyToNode = () => true;
    canvas.flyToNode('a');
    assert.equal(canvas._autoFit.armed, true, 'focus calls during a hold keep the host refit');
    release();
    canvas.flyToNode('a');
    assert.equal(canvas._autoFit.armed, false);

    let settled = [];
    canvas.addEventListener('viewport-settled', (event) => settled.push(event.detail));
    canvas.ref.canvasContainer.getBoundingClientRect = () => ({
      left: 0,
      top: 0,
      width: 800,
      height: 600,
    });
    canvas.setNodePosition('c', 900, 400);
    canvas.fitView();
    for (let frame = 0; frame < 60 && settled.length === 0; frame += 1) await settle();
    assert.equal(settled.length, 1, 'a fit emits viewport-settled when it reaches its viewport');
    assert.equal(settled[0].zoom, canvas.$.zoom);
  } finally {
    teardownDom();
  }
});
