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

/**
 * Counts the window listeners that are currently attached, by event type.
 * @returns {{ count: (type: string) => number, restore: () => void }}
 */
function trackWindowListeners() {
  let active = new Map();
  let add = window.addEventListener;
  let remove = window.removeEventListener;
  window.addEventListener = function (type, listener, options) {
    if (!active.has(type)) active.set(type, new Set());
    active.get(type).add(listener);
    return add.call(this, type, listener, options);
  };
  window.removeEventListener = function (type, listener, options) {
    active.get(type)?.delete(listener);
    return remove.call(this, type, listener, options);
  };
  return {
    count: (type) => active.get(type)?.size || 0,
    restore: () => {
      window.addEventListener = add;
      window.removeEventListener = remove;
    },
  };
}

/**
 * Counts animation frame requests made while the callback runs.
 * @param {() => Promise<void>} callback
 * @returns {Promise<number>}
 */
async function countFrames(callback) {
  let request = globalThis.requestAnimationFrame;
  let frames = 0;
  globalThis.requestAnimationFrame = (handler) => {
    frames += 1;
    return request(handler);
  };
  try {
    await callback();
  } finally {
    globalThis.requestAnimationFrame = request;
  }
  return frames;
}

async function frameTicks(count) {
  for (let index = 0; index < count; index += 1) await settle();
}

test('Minimap draws only while shown and attaches window drag listeners only during a drag', async () => {
  installDom();
  let listeners = trackWindowListeners();
  try {
    await import('../canvas/Minimap/Minimap.js');
    let minimap = document.createElement('node-minimap');
    document.body.append(minimap);
    await settle();
    assert.equal(listeners.count('pointermove'), 0, 'no window listener before a drag');

    let state = () => ({ nodes: [], transform: { x: 0, y: 0, k: 1 }, containerSize: { width: 100, height: 100 } });
    let visibleFrames = await countFrames(async () => {
      minimap.setStateGetter(state);
      minimap.setStateGetter(state);
      await frameTicks(5);
    });
    assert.ok(visibleFrames >= 3 && visibleFrames <= 6, `one loop runs while shown (${visibleFrames} frames)`);

    minimap.hidden = true;
    await settle();
    let hiddenFrames = await countFrames(() => frameTicks(5));
    assert.equal(hiddenFrames, 0, 'a hidden minimap requests no frames');

    minimap.hidden = false;
    minimap.suspendLayout();
    minimap.update();
    let suspendedFrames = await countFrames(() => frameTicks(5));
    assert.equal(suspendedFrames, 0, 'a suspended minimap requests no frames');

    let resumedFrames = await countFrames(async () => {
      minimap.resumeLayout();
      await frameTicks(3);
    });
    assert.ok(resumedFrames > 0, 'resume draws again');

    let canvas = minimap.querySelector('canvas');
    canvas.dispatchEvent(new Event('pointerdown'));
    assert.equal(listeners.count('pointermove'), 1, 'a drag listens on the window');
    window.dispatchEvent(new Event('pointerup'));
    assert.equal(listeners.count('pointermove'), 0, 'the drag end removes the window listener');
    assert.equal(listeners.count('pointerup'), 0);

    canvas.dispatchEvent(new Event('pointerdown'));
    minimap.destroyCallback();
    assert.equal(listeners.count('pointermove'), 0, 'destroy removes a drag listener');
  } finally {
    listeners.restore();
    teardownDom();
  }
});

test('NodeCanvas setEditor disposes the previous connect flow and connection renderer', async () => {
  installDom();
  let listeners = trackWindowListeners();
  try {
    let firstEditor = await createGraph();
    let canvas = document.createElement('node-canvas');
    document.body.append(canvas);
    await settle();
    canvas.setEditor(firstEditor);
    await settle();
    let pointerMoveAfterFirstBuild = listeners.count('pointermove');
    let firstRenderer = canvas._connRenderer;
    let firstRendererDestroyed = 0;
    firstRenderer.destroy = ((destroy) => function () {
      firstRendererDestroyed += 1;
      return destroy?.call(this);
    })(firstRenderer.destroy);

    for (let build = 0; build < 3; build += 1) {
      canvas.setEditor(await createGraph());
      await settle();
    }
    assert.equal(listeners.count('pointermove'), pointerMoveAfterFirstBuild, 'rebuilds keep one window listener set');
    assert.equal(firstRendererDestroyed, 1, 'the replaced renderer is destroyed');

    let lastRenderer = canvas._connRenderer;
    let lastRendererDestroyed = 0;
    lastRenderer.destroy = () => { lastRendererDestroyed += 1; };
    canvas.destroyCallback();
    assert.equal(lastRendererDestroyed, 1, 'destroy disposes the current renderer');
    assert.equal(listeners.count('pointermove'), 0, 'destroy removes every window pointer listener');
  } finally {
    listeners.restore();
    teardownDom();
  }
});

test('CellBg presents no frames while suspended, detached or without area, and keeps observers across a move', async () => {
  installDom();
  let { CellBg } = await import('../effects/CellBg/CellBg.js');
  let requested = [];
  let request = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = (callback) => {
    requested.push(callback);
    return requested.length;
  };
  try {
    let background = Object.create(CellBg.prototype);
    let parent = { clientWidth: 0, clientHeight: 0 };
    let roDisconnects = 0;
    Object.defineProperty(background, '$', { value: { active: false } });
    Object.assign(background, {
      _available: true,
      _frameRequest: null,
      _externalFrameDrive: false,
      running: false,
      isAnimating: false,
      currentSpeed: 0,
      accumulator: 0,
      cols: 0,
      rows: 0,
      grid: new Uint8Array(0),
      radii: new Float32Array(0),
      canvas: { parentElement: parent, _w: 0 },
      ro: { disconnect: () => { roDisconnects += 1; } },
      dispatchEvent: () => true,
    });
    Object.defineProperty(background, 'ownerDocument', { value: null });
    Object.defineProperty(background, 'isConnected', { configurable: true, writable: true, value: true });
    background.renderLoop = CellBg.prototype.renderLoop.bind(background);

    background._start('pulse');
    assert.equal(requested.length, 1);
    requested.shift()();
    assert.equal(requested.length, 0, 'a zero-size element schedules no next frame');

    parent.clientWidth = 200;
    parent.clientHeight = 100;
    background._resumeFrames();
    assert.equal(requested.length, 1, 'gaining area resumes the frames');
    requested.shift()();
    assert.equal(requested.length, 1, 'a visible element keeps animating');

    background._layoutSuspended = true;
    requested.shift()();
    assert.equal(requested.length, 0, 'a suspended element schedules no next frame');
    background._layoutSuspended = false;
    background._resumeFrames();
    assert.equal(requested.length, 1);

    background.isConnected = false;
    background.disconnectedCallback();
    assert.equal(roDisconnects, 0, 'a disconnect keeps the resize observer for a reconnect');
    background.isConnected = true;
    background._resumeFrames();
    assert.equal(requested.length, 2, 'a reconnect resumes the frames');

    background.destroyCallback();
    assert.equal(roDisconnects, 1, 'destroy disconnects the resize observer');
  } finally {
    globalThis.requestAnimationFrame = request;
    teardownDom();
  }
});

test('CanvasGraph keeps its observers across a disconnect and releases them on destroy', async () => {
  installDom();
  let { CanvasGraph } = await import('../canvas/CanvasGraph/CanvasGraph.js');
  let graph = Object.create(CanvasGraph.prototype);
  let calls = {
    resize: 0,
    theme: 0,
  };
  Object.assign(graph, {
    _resizeObserver: { disconnect: () => { calls.resize += 1; } },
    _themeObserver: { disconnect: () => { calls.theme += 1; } },
    _autoFit: { release() {} },
    _mediaImages: new Map(),
    disableDeviceOrientationParallax() {},
  });
  Object.defineProperty(graph, 'ownerDocument', { value: null });

  graph.disconnectedCallback();
  assert.deepEqual(calls, { resize: 0, theme: 0 }, 'a disconnect keeps one-time observers');
  graph.destroyCallback();
  assert.deepEqual(calls, { resize: 1, theme: 1 }, 'destroy releases them');
});

test('LayoutSidebar setSections replaces its router subscription', async () => {
  installDom();
  try {
    await import('../layout/LayoutSidebar/LayoutSidebar.js');
    let sidebar = document.createElement('layout-sidebar');
    document.body.append(sidebar);
    await settle();
    sidebar.routerSync = true;
    let sections = [
      {
        id: 'files',
        icon: 'folder',
        label: 'Files',
      },
    ];
    sidebar.setSections(sections);
    let subscriptions = sidebar.allSubs.size;
    sidebar.setSections(sections);
    sidebar.setSections(sections);
    assert.equal(sidebar.allSubs.size, subscriptions);
  } finally {
    teardownDom();
  }
});
