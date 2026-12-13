import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Connection, Input, Node, NodeEditor, Output, Socket } from '../core/index.js';
import { buildFileGraph, buildStructuredGraph } from '../canvas/project-graph-builder.js';

let skeleton = {
  f: {
    'src/': ['main.js'],
    'src/ui/': ['view.js', 'button.js'],
    'src/data/': ['store.js'],
  },
  I: {
    'src/main.js': ['./ui/view.js', './data/store.js', 'node:fs'],
    'src/ui/view.js': ['./button.js', '../data/store.js'],
  },
};

function collectConnectionIds(editor, ids = []) {
  for (let connection of editor.getConnections()) ids.push(connection.id);
  for (let node of editor.getNodes()) {
    if (node.getInnerEditor) collectConnectionIds(node.getInnerEditor(), ids);
  }
  return ids.sort();
}

test('Connection keeps an explicit id and still generates one by default', () => {
  let socket = new Socket('any');
  let source = new Node('a');
  let target = new Node('b');
  source.addOutput('out', new Output(socket, ''));
  target.addInput('in', new Input(socket, ''));

  assert.equal(new Connection(source, 'out', target, 'in', { id: 'a->b' }).id, 'a->b');
  let generated = [new Connection(source, 'out', target, 'in').id, new Connection(source, 'out', target, 'in').id];
  assert.match(generated[0], /^conn_/);
  assert.notEqual(generated[0], generated[1]);
});

test('editor JSON round trips keep connection ids', () => {
  let socket = new Socket('any');
  let editor = new NodeEditor();
  let source = new Node('a', { id: 'a' });
  let target = new Node('b', { id: 'b' });
  source.addOutput('out', new Output(socket, ''));
  target.addInput('in', new Input(socket, ''));
  editor.addNode(source);
  editor.addNode(target);
  editor.addConnection(new Connection(source, 'out', target, 'in', { id: 'a->b' }));

  let restored = new NodeEditor().fromJSON(editor.toJSON());
  assert.deepEqual(restored.getConnections().map((connection) => connection.id), ['a->b']);
});

test('project graph builds give the same connection ids for the same skeleton', () => {
  let flatIds = collectConnectionIds(buildFileGraph(skeleton).editor);
  assert.deepEqual(flatIds, collectConnectionIds(buildFileGraph(skeleton).editor));
  assert.deepEqual(flatIds, [
    'pg-import:src/main.js->src/data/store.js',
    'pg-import:src/main.js->src/ui/view.js',
    'pg-import:src/ui/view.js->src/data/store.js',
    'pg-import:src/ui/view.js->src/ui/button.js',
  ]);

  let structuredIds = collectConnectionIds(buildStructuredGraph(skeleton).editor);
  assert.deepEqual(structuredIds, collectConnectionIds(buildStructuredGraph(skeleton).editor));
  assert.ok(structuredIds.includes('pg-import:src/ui/view.js->src/ui/button.js'));
  assert.ok(structuredIds.every((id) => id.startsWith('pg-import:') || id.startsWith('pg-dir:')));
});
