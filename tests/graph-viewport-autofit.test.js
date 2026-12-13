import { acquireCurrentTestFileLock } from './test-lock.js';
await acquireCurrentTestFileLock(import.meta.url);

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseHTML } from 'linkedom';

import { computeTreeLayout } from '../canvas/AutoLayout.js';
import { SubgraphRouter } from '../canvas/SubgraphRouter.js';
import { resolveViewportFit } from '../canvas/CanvasViewport.js';
import { ViewportAutoFit } from '../canvas/ViewportAutoFit.js';
import {
  buildFlatPathHash,
  getGraphHashNavigationState,
  resolveFlatHashChange,
  resolveGraphNodeClick,
  resolveToolbarAction,
  shouldFitForceLayoutInitialTick,
} from '../canvas/graph-explorer.js';
import { parseGraphHash } from '../layout/LayoutRouter/LayoutRouter.js';

let bounds = {
  minX: 0,
  minY: 0,
  maxX: 2000,
  maxY: 4000,
};

test('resolveViewportFit keeps the default centered fit', () => {
  let fit = resolveViewportFit(bounds, { width: 400, height: 600 }, { padding: 50 });
  assert.equal(fit.zoom, Math.min(300 / 2000, 500 / 4000));
  assert.equal(fit.panX, 200 - 1000 * fit.zoom);
  assert.equal(fit.panY, 300 - 2000 * fit.zoom);
});

test('resolveViewportFit honours a readable zoom floor and aligns oversized content to its start', () => {
  let centered = resolveViewportFit(bounds, { width: 400, height: 600 }, { padding: 50, minZoom: 0.7 });
  assert.equal(centered.zoom, 0.7);
  assert.equal(centered.panX, 200 - 1000 * 0.7);

  let start = resolveViewportFit(bounds, { width: 400, height: 600 }, { padding: 50, minZoom: 0.7, align: 'start' });
  assert.equal(start.zoom, 0.7);
  assert.equal(start.panX, 50);
  assert.equal(start.panY, 50);

  let small = resolveViewportFit({ minX: 10, minY: 10, maxX: 110, maxY: 60 }, { width: 400, height: 600 }, {
    padding: 50,
    maxZoom: 1,
    align: 'start',
  });
  assert.equal(small.zoom, 1);
  assert.equal(small.panX, 200 - 60, 'content that fits stays centered');
  assert.equal(resolveViewportFit(bounds, { width: 20, height: 20 }), null);
});

test('ViewportAutoFit repeats an armed fit after container resizes until released', () => {
  let prior = {
    requestAnimationFrame: globalThis.requestAnimationFrame,
    cancelAnimationFrame: globalThis.cancelAnimationFrame,
  };
  let frames = [];
  globalThis.requestAnimationFrame = (callback) => frames.push(callback);
  globalThis.cancelAnimationFrame = (id) => {
    frames[id - 1] = null;
  };
  let flush = () => {
    let pending = frames;
    frames = [];
    for (let callback of pending) callback?.();
  };
  try {
    let calls = [];
    let autoFit = new ViewportAutoFit((options) => calls.push(options));

    autoFit.handleResize(800, 600);
    flush();
    assert.equal(calls.length, 0, 'nothing is refitted before a fit is armed');

    autoFit.arm({ minZoom: 0.7, align: 'start' });
    autoFit.handleResize(800, 600);
    flush();
    assert.equal(calls.length, 0, 'an unchanged size does not refit');

    autoFit.handleResize(430, 580);
    autoFit.handleResize(420, 580);
    flush();
    assert.deepEqual(calls, [{ minZoom: 0.7, align: 'start' }], 'resizes within one frame refit once');

    autoFit.handleResize(0, 0);
    flush();
    autoFit.handleResize(420, 580);
    flush();
    assert.equal(calls.length, 2, 'a hidden panel refits when it becomes visible again');

    autoFit.release();
    assert.equal(autoFit.armed, false);
    autoFit.handleResize(900, 700);
    flush();
    assert.equal(calls.length, 2, 'a released fit stays released');
  } finally {
    globalThis.requestAnimationFrame = prior.requestAnimationFrame;
    globalThis.cancelAnimationFrame = prior.cancelAnimationFrame;
  }
});

test('CanvasGraph fitView arms resize refits only on request and manual moves release them', async () => {
  let { window } = parseHTML('<html><body></body></html>');
  let globalKeys = ['window', 'document', 'HTMLElement', 'customElements', 'CustomEvent', 'Event', 'EventTarget', 'Node', 'CSSStyleSheet'];
  let descriptors = new Map(globalKeys.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (let key of globalKeys.slice(0, -1)) {
    Object.defineProperty(globalThis, key, { configurable: true, value: window[key] || window });
  }
  Object.defineProperty(globalThis, 'CSSStyleSheet', {
    configurable: true,
    value: class CSSStyleSheet { replaceSync() {} },
  });
  try {
    let { CanvasGraph } = await import('../canvas/CanvasGraph/CanvasGraph.js');
    let graph = Object.create(CanvasGraph.prototype);
    graph._autoFit = new ViewportAutoFit(() => {});
    graph.nodePositions = new Map();

    graph.fitView({ padding: 24, minZoom: 0.4, refitOnResize: true });
    assert.equal(graph._autoFit.armed, true, 'a fit requested before layout is kept for the next resize');

    graph.fitView();
    assert.equal(graph._autoFit.armed, false, 'a plain fit replaces the resize policy');

    graph.fitView({ refitOnResize: true });
    graph.canvas = { getBoundingClientRect: () => ({ width: 800, height: 600, left: 0, top: 0 }) };
    graph.zoom = 1;
    graph._targetZoom = 1;
    graph._clampZoom = (zoom) => zoom;
    graph._wakeLoop = () => {};
    graph.applyWheelZoom({ clientX: 10, clientY: 10, deltaY: -100, deltaMode: 0 });
    assert.equal(graph._autoFit.armed, false, 'a wheel zoom releases the fit');
  } finally {
    for (let key of globalKeys) {
      let descriptor = descriptors.get(key);
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  }
});

function treeEditor(count) {
  let nodes = Array.from({ length: count }, (_, index) => ({
    id: `dir-${index}`,
    label: `area-${String(index).padStart(2, '0')}`,
  }));
  return {
    getNodes: () => nodes,
    getConnections: () => [],
  };
}

test('computeTreeLayout wraps top-level subtrees into columns near a target aspect', () => {
  let editor = treeEditor(12);
  let options = {
    nodeWidth: 250,
    nodeHeight: 240,
    gapX: 40,
    gapY: 60,
    startX: 60,
    startY: 60,
  };

  let column = computeTreeLayout(editor, options);
  assert.equal(new Set(Object.values(column).map((pos) => pos.x)).size, 1, 'without a target aspect the roots stay in one column');

  let wrapped = computeTreeLayout(editor, { ...options, targetAspect: 434 / 578 });
  let columns = new Set(Object.values(wrapped).map((pos) => pos.x));
  assert.equal(columns.size, 3);
  let rows = new Set(Object.values(wrapped).map((pos) => pos.y));
  assert.equal(rows.size, 4);
  let width = Math.max(...Object.values(wrapped).map((pos) => pos.x + 250)) - 60;
  let height = Math.max(...Object.values(wrapped).map((pos) => pos.y + 240)) - 60;
  assert.ok(Math.abs(width / height - 434 / 578) < 0.15, `aspect ${width / height}`);
  assert.deepEqual(wrapped['dir-0'], { x: 60, y: 60 });
  let ids = Object.keys(wrapped);
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      let a = wrapped[ids[i]];
      let b = wrapped[ids[j]];
      assert.ok(Math.abs(a.x - b.x) >= 250 || Math.abs(a.y - b.y) >= 240, `${ids[i]} overlaps ${ids[j]}`);
    }
  }
});

test('graph hash helpers keep graph state under the host route prefix', () => {
  assert.deepEqual(parseGraphHash('#follow?project=p1').path, '', 'another route has no graph path');
  assert.equal(parseGraphHash('#graph/src/ui?focus=a.js').path, 'src/ui');
  assert.equal(parseGraphHash('#follow/src/ui?project=p1', 'follow').path, 'src/ui');
  assert.equal(parseGraphHash('#follow?project=p1', 'follow').params.get('project'), 'p1');

  let params = new URLSearchParams('project=p1&mode=flat');
  assert.equal(buildFlatPathHash('src', params, 'follow'), '#follow/src?project=p1&mode=flat');
  assert.equal(buildFlatPathHash('', params), '#graph?project=p1&mode=flat');

  assert.deepEqual(resolveFlatHashChange('#follow/src?focus=src%2Fa.js', 'follow'), {
    path: 'src',
    focus: 'src/a.js',
  });
  assert.equal(resolveFlatHashChange('#follow/src', 'graph'), null);
  assert.equal(resolveFlatHashChange('#graph/src?focus=a.js').path, 'src');

  assert.equal(getGraphHashNavigationState('#follow?project=p1&mode=flat', 'follow').shouldRestore, false);
  assert.equal(getGraphHashNavigationState('#follow?project=p1&focus=a.js', 'follow').shouldRestore, true);
  assert.equal(getGraphHashNavigationState('#follow/src/?in=1', 'follow').hasPath, true);
  assert.equal(getGraphHashNavigationState('#graph/src/').shouldRestore, true);
  assert.equal(getGraphHashNavigationState('#graph?style=pcb').shouldRestore, false);
  assert.equal(shouldFitForceLayoutInitialTick('#follow?project=p1', 'follow'), true);
  assert.equal(shouldFitForceLayoutInitialTick('#graph?focus=a.js'), false);

  let click = resolveGraphNodeClick({
    nodeId: 'n1',
    path: 'src/ui/a.js',
    depth: 1,
    hash: '#follow/src/ui/?in=1&project=p1',
    prefix: 'follow',
  });
  assert.deepEqual(click.hashUpdates, [['focus', 'a.js'], ['in', '1']]);
  assert.deepEqual(resolveToolbarAction({ action: 'view-code', nodeId: 'n1', viewMode: 'structured', path: 'src/a.js' }), {
    type: 'open-file',
    file: 'src/a.js',
    hash: '#explorer/src/a.js',
  });
});

test('SubgraphRouter exit keeps the route segment out of the focus parameter', () => {
  let prior = {
    window: globalThis.window,
    history: globalThis.history,
    requestAnimationFrame: globalThis.requestAnimationFrame,
  };
  let location = {
    hash: '#follow?project=p1&focus=src%2Fa.js',
  };
  globalThis.window = {
    location,
  };
  globalThis.history = {
    replaceState: (_state, _title, url) => {
      location.hash = url;
    },
  };
  globalThis.requestAnimationFrame = (callback) => callback();
  let canvas = new EventTarget();
  let calls = [];
  canvas.fitView = () => calls.push(['fit']);
  canvas.flyToNode = (nodeId) => calls.push(['fly', nodeId]);
  let router = new SubgraphRouter(canvas, {
    hashPrefix: 'follow',
    dirNodeMap: new Map([
      [
        'src/',
        'dir-src',
      ],
    ]),
  });
  try {
    canvas.dispatchEvent(new CustomEvent('subgraph-exit', { detail: { level: 0 } }));
    assert.equal(location.hash, '#follow?project=p1');

    location.hash = '#follow/src/?in=1&project=p1';
    canvas.dispatchEvent(new CustomEvent('subgraph-exit', { detail: { level: 0 } }));
    assert.equal(location.hash, '#follow?project=p1&focus=src%2F');
    assert.deepEqual(calls, [
      [
        'fit',
      ],
      [
        'fly',
        'dir-src',
      ],
    ]);
  } finally {
    router.destroy();
    globalThis.window = prior.window;
    globalThis.history = prior.history;
    globalThis.requestAnimationFrame = prior.requestAnimationFrame;
  }
});

test('NodeCanvas forwards fit floors, arms resize refits and suppresses the inspector on request', async () => {
  let { window } = parseHTML('<html><body></body></html>');
  let globalKeys = ['window', 'document', 'HTMLElement', 'customElements', 'CustomEvent', 'Event', 'EventTarget', 'Node', 'CSSStyleSheet'];
  let descriptors = new Map(globalKeys.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (let key of globalKeys.slice(0, -1)) {
    Object.defineProperty(globalThis, key, { configurable: true, value: window[key] || window });
  }
  Object.defineProperty(globalThis, 'CSSStyleSheet', {
    configurable: true,
    value: class CSSStyleSheet { replaceSync() {} },
  });
  try {
    let { NodeCanvas } = await import('../canvas/NodeCanvas/NodeCanvas.js');
    let fits = [];
    let canvas = Object.create(NodeCanvas.prototype);
    canvas._autoFit = new ViewportAutoFit(() => {});
    canvas._viewport = {
      fitView(options) {
        fits.push(options);
        return true;
      },
      cancelAnimation() {},
    };
    canvas._settleConnectionsAfterViewport = () => {};
    canvas._hideFocusTransitionMarker = () => {};

    assert.equal(canvas.fitView({ minZoom: 0.7, align: 'start', refitOnResize: true }), true);
    assert.deepEqual(fits.at(-1), { minZoom: 0.7, align: 'start' });
    assert.equal(canvas._autoFit.armed, true);

    canvas._cancelViewportMotionForManualInteraction();
    assert.equal(canvas._autoFit.armed, false, 'a manual pan or zoom releases the fit');

    let attributes = new Set();
    let inspector = { hidden: false, cleared: 0, clear() { this.cleared += 1; } };
    canvas.ref = { inspector };
    canvas.toggleAttribute = (name, active) => (active ? attributes.add(name) : attributes.delete(name));
    canvas.setInspector(false);
    assert.equal(canvas._inspectorEnabled, false);
    assert.equal(inspector.hidden, true);
    assert.equal(inspector.cleared, 1);
    assert.equal(attributes.has('data-inspector-none'), true);
    canvas.setInspector(true);
    assert.equal(attributes.has('data-inspector-none'), false);
  } finally {
    for (let key of globalKeys) {
      let descriptor = descriptors.get(key);
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  }
});
