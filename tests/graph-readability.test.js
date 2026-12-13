import assert from 'node:assert/strict';
import { test } from 'node:test';

import { pickFocusNeighborhood } from '../canvas/NeighborhoodFocus.js';
import { SubgraphRouter } from '../canvas/SubgraphRouter.js';
import { createCanvasGraphStore, findSingleRootGroup } from '../canvas/graph-model.js';
import { buildGraphStatItems } from '../graph/project-graph-build.js';

test('pickFocusNeighborhood keeps the node first and its nearest connected neighbours', () => {
  let ids = pickFocusNeighborhood({
    nodeId: 'a',
    connections: [
      {
        from: 'a',
        to: 'far',
      },
      {
        from: 'near',
        to: 'a',
      },
      {
        from: 'a',
        to: 'mid',
      },
      {
        from: 'x',
        to: 'y',
      },
      {
        from: 'a',
        to: 'a',
      },
    ],
    positions: {
      a: [0, 0],
      far: [900, 0],
      near: [50, 0],
      mid: [300, 0],
      x: [10, 0],
      y: [20, 0],
    },
    limit: 2,
  });
  assert.deepEqual(ids, [
    'a',
    'near',
    'mid',
  ]);
});

test('findSingleRootGroup opens a lone root group, down a chain of single-child groups', () => {
  let chain = createCanvasGraphStore({
    nodes: [
      {
        id: 'repo',
        parentId: null,
      },
      {
        id: 'repo/src',
        parentId: 'repo',
      },
      {
        id: 'repo/src/a.js',
        parentId: 'repo/src',
      },
      {
        id: 'repo/src/b.js',
        parentId: 'repo/src',
      },
    ],
  });
  assert.equal(findSingleRootGroup(chain), 'repo/src');

  let twoRoots = createCanvasGraphStore({
    nodes: [
      {
        id: 'a',
      },
      {
        id: 'b',
      },
    ],
  });
  assert.equal(findSingleRootGroup(twoRoots), null);

  let loneFile = createCanvasGraphStore({
    nodes: [
      {
        id: 'a.js',
      },
    ],
  });
  assert.equal(findSingleRootGroup(loneFile), null);
});

test('buildGraphStatItems separates project totals from the visible view and takes host labels', () => {
  let items = buildGraphStatItems({
    skeletonStats: {
      functions: 12,
      classes: 3,
    },
    fileCount: 40,
    visibleNodeCount: 7,
    edgeCount: 9,
    viaCount: 0,
    labels: {
      files: 'project files',
      visible: 'shown',
      edges: 'shown links',
    },
  });
  assert.deepEqual(items, [
    [40, 'project files'],
    [12, 'fn'],
    [3, 'cls'],
    [7, 'shown'],
    [9, 'shown links'],
  ]);
});

test('SubgraphRouter shows a navigated node with its neighbourhood when configured', () => {
  let previousWindow = globalThis.window;
  globalThis.window = /** @type {any} */ ({
    location: {
      hash: '',
    },
  });
  try {
    let calls = [];
    let canvas = Object.assign(new EventTarget(), {
      getPositions: () => ({
        n1: [0, 0],
      }),
      flyToNode: (id, options) => calls.push(['flyToNode', id, options]),
      focusNeighborhood: (id, options) => calls.push(['focusNeighborhood', id, options]),
    });
    let router = new SubgraphRouter(canvas, {
      fileMap: new Map([['src/a.js', 'n1']]),
    });
    router.navigateTo('src/a.js');
    router.updateConfig({
      focusNeighborhood: {
        limit: 4,
      },
    });
    router.navigateTo('src/a.js');
    router.destroy();
    assert.deepEqual(calls, [
      ['flyToNode', 'n1', { zoom: 0.8 }],
      ['focusNeighborhood', 'n1', { limit: 4 }],
    ]);
  } finally {
    globalThis.window = previousWindow;
  }
});
