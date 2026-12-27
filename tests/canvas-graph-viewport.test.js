import { acquireCurrentTestFileLock } from './test-lock.js';
await acquireCurrentTestFileLock(import.meta.url);

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseHTML } from 'linkedom';

test('CanvasGraph exposes clamped absolute viewport projection', async () => {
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
    let labels = [];
    let context = {
      save() {}, restore() {}, strokeText() {},
      fillText(...args) { labels.push(args); },
    };
    graph._textRgb = [255, 255, 255];
    graph._bgRgb = [0, 0, 0];
    graph.zoom = 2;
    graph._drawNodeLabel(context, { label: 'Node' }, { x: 32, y: 20 }, 8, 1);
    assert.deepEqual(labels, [['Node', 32, 34, 72]]);
    assert.match(context.font, /6px/);
    let wakeCount = 0;
    graph.canvas = { getBoundingClientRect: () => ({ width: 800, height: 600 }) };
    graph.zoom = 0.5;
    graph.panX = 10;
    graph.panY = 20;
    graph._targetZoom = 0.5;
    graph._targetPanX = null;
    graph._targetPanY = null;
    graph._clampZoom = (zoom) => Math.max(0.25, Math.min(2, zoom));
    graph._wakeLoop = () => { wakeCount += 1; };

    assert.deepEqual(graph.getViewport(), { zoom: 0.5, panX: 10, panY: 20 });
    assert.deepEqual(graph.setViewport({ zoom: 4, panX: 100, panY: 120 }), {
      zoom: 2,
      panX: 100,
      panY: 120,
    });
    assert.equal(graph._targetPanX, null);
    assert.equal(graph._targetPanY, null);
    assert.equal(wakeCount, 1);

    assert.deepEqual(graph.setViewport({ zoom: 1.25, panX: 40, panY: 60, animate: true }), {
      zoom: 2,
      panX: 100,
      panY: 120,
    });
    assert.equal(graph._targetZoom, 1.25);
    assert.equal(graph._targetPanX, 40);
    assert.equal(graph._targetPanY, 60);
    assert.equal(wakeCount, 2);
    assert.throws(() => graph.setViewport({ zoom: Number.NaN, panX: 0, panY: 0 }), /finite zoom/);

    let node = { id: 'step', label: 'Run', state: { status: 'running' } };
    graph.graphDB = { nodes: new Map([[node.id, node]]) };
    graph.nodePositions = new Map([[node.id, { x: 40, y: -10 }]]);
    let camera = graph.getViewport();
    let wakes = wakeCount;
    assert.equal(graph.patchGraphNodes([{ id: 'step', label: 'Discard' }, { id: 'other' }]), false);
    assert.equal(graph.patchGraphNodes([{ id: 'step', parentId: 'new' }]), false);
    assert.equal(node.label, 'Run');
    assert.equal(graph.patchGraphNodes([{ id: 'step', label: 'Done', state: { status: 'completed' } }]), true);
    assert.equal(node.state.status, 'completed');
    assert.equal(node.label, 'Done');
    assert.equal(graph.graphDB.nodes.get(node.id), node);
    assert.deepEqual(graph.nodePositions.get(node.id), { x: 40, y: -10 });
    assert.deepEqual(graph.getViewport(), camera);
    assert.equal(wakeCount, wakes + 1);

    graph.smoothPositions = new Map();
    graph._nodeAppearances = new Map();
    graph._usesCrystalForceLayout = () => true;
    graph._queueNodeAppearances = () => {};
    graph.currentGroupId = 'group';
    graph.activeNode = node;
    graph.loadLevel = group => {
      graph.currentGroupId = group;
      graph.nodeMap = graph.graphDB.nodes;
      graph.activeNode = null;
    };
    graph.updateInteractionDepths = () => {};
    let model = { nodes: [{ id: 'group' }, { id: 'step', label: 'Updated' }] };
    graph.setGraphModel(model, { reuseNodes: true });
    assert.equal(graph.activeNode, node);
    assert.equal(node.label, 'Updated');
    assert.equal(graph.currentGroupId, 'group');
    graph.setGraphModel(model);
    assert.notEqual(graph.graphDB.nodes.get(node.id), node);
    assert.equal(graph.currentGroupId, null);
  } finally {
    for (let key of globalKeys) {
      let descriptor = descriptors.get(key);
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  }
});

test('CanvasViewport grid LOD keeps dots legible across deep zoom', async () => {
  const { resolveGridLOD } = await import('../canvas/CanvasViewport.js');

  const zooms = [1, 0.5, 0.49, 0.24, 0.170527, 0.08, 0.0742262, 0.001];
  const expectedScales = {
    '1': 1,
    '0.5': 1,
    '0.49': 2,
    '0.24': 4,
    '0.170527': 4,
    '0.08': 8,
    '0.0742262': 8,
    '0.001': 512,
  };

  for (const zoom of zooms) {
    const scale = resolveGridLOD(zoom);
    const expectedScale = expectedScales[String(zoom)];
    assert.equal(scale, expectedScale, `zoom ${zoom} expected scale ${expectedScale} but got ${scale}`);

    const finalScreenScale = zoom * scale;
    assert.ok(
      finalScreenScale >= 0.5 && finalScreenScale <= 1.0,
      `zoom ${zoom} with scale ${scale} gave screen scale ${finalScreenScale} outside [0.5, 1]`
    );
  }

  for (const invalidZoom of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.equal(resolveGridLOD(invalidZoom), 1);
  }
});

test('CanvasViewport fitView can apply the final viewport without animation', async () => {
  let prior = Object.fromEntries(['requestAnimationFrame', 'cancelAnimationFrame', 'getComputedStyle']
    .map((name) => [name, globalThis[name]]));
  let scheduledFrames = 0;
  globalThis.requestAnimationFrame = () => {
    scheduledFrames += 1;
    return scheduledFrames;
  };
  globalThis.cancelAnimationFrame = () => {};
  globalThis.getComputedStyle = () => ({
    getPropertyValue: () => '',
  });
  try {
    let { CanvasViewport } = await import('../canvas/CanvasViewport.js');
    let viewportAttributes = new Map();
    let canvas = {
      $: { zoom: 1, panX: 0, panY: 0 },
      ref: {
        canvasContainer: {
          getBoundingClientRect: () => ({ width: 800, height: 600 }),
        },
        inspector: null,
        quickToolbar: null,
      },
      style: {},
      querySelector: () => null,
      toggleAttribute(name, active) {
        if (active) viewportAttributes.set(name, '');
        else viewportAttributes.delete(name);
      },
    };
    let nodeViews = new Map([['node', {
      _position: { x: 1000, y: 400 },
      offsetWidth: 200,
      offsetHeight: 100,
    }]]);
    let viewport = new CanvasViewport({
      canvas,
      nodeViews,
      viewManager: {},
      getConnRenderer: () => ({
        resumeProgressiveRendering() {},
        refreshViewportTransform() {},
      }),
    });

    assert.equal(viewport.fitView({ animate: false, transition: false }), true);
    assert.notEqual(canvas.$.panX, 0);
    assert.notEqual(canvas.$.panY, 0);
    assert.equal(canvas._viewportAnimating, false);
    assert.equal(viewportAttributes.has('data-viewport-animating'), false);
    assert.equal(scheduledFrames, 1, 'only deferred culling is scheduled; no viewport animation frame is queued');
  } finally {
    for (let [name, value] of Object.entries(prior)) {
      if (value === undefined) delete globalThis[name];
      else globalThis[name] = value;
    }
  }
});
