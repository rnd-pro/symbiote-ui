import { acquireCurrentTestFileLock } from './test-lock.js';
await acquireCurrentTestFileLock(import.meta.url);

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { parseHTML } from 'linkedom';

async function loadCanvasGraph() {
  let { window } = parseHTML('<html><body></body></html>');
  for (let key of ['window', 'document', 'HTMLElement', 'customElements', 'CustomEvent', 'Event', 'EventTarget', 'Node']) {
    globalThis[key] ??= window[key] || window;
  }
  globalThis.CSSStyleSheet ??= class CSSStyleSheet {
    replaceSync() {}
  };
  let { CanvasGraph } = await import('../canvas/CanvasGraph/CanvasGraph.js');
  return CanvasGraph;
}

function createGraph(CanvasGraph, infoText) {
  let graph = Object.create(CanvasGraph.prototype);
  Object.defineProperty(graph, '$', {
    value: { infoText },
  });
  graph.adjMap = new Map([['src/app.js', new Set(['a', 'b'])]]);
  return graph;
}

let node = {
  id: 'src/app.js',
  label: 'app.js',
  type: 'action',
  exports: ['start', 'stop'],
};

test('flat graph info lines show only node data until the host supplies labels', async () => {
  let CanvasGraph = await loadCanvasGraph();
  assert.deepEqual(createGraph(CanvasGraph, {})._buildInfoLines(node), ['app.js', 'src/app.js']);
});

test('flat graph info lines use the host labels', async () => {
  let CanvasGraph = await loadCanvasGraph();
  let lines = createGraph(CanvasGraph, {
    type: 'Kind',
    types: {
      action: 'Script',
    },
    connections: 'Links',
    exports: 'Public',
  })._buildInfoLines(node);
  assert.deepEqual(lines, ['app.js', 'src/app.js', '', 'Kind: Script', 'Links: 2', '', 'Public:', '  start', '  stop']);
});

test('the flat graph renderer carries no English info labels', async () => {
  let source = await readFile(new URL('../canvas/CanvasGraph/CanvasGraph.js', import.meta.url), 'utf8');
  for (let label of ['Type:', 'Connections:', 'Children:', 'Exports:', 'Lines:', "'Directory'"]) {
    assert.equal(source.includes(label), false, label);
  }
});
