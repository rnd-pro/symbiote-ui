import { acquireCurrentTestFileLock } from './test-lock.js';
await acquireCurrentTestFileLock(import.meta.url);

import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createGraph,
  installDom,
  renderedNodeIds,
  settle,
  teardownDom,
} from './helpers/node-canvas-dom.js';

test('graph-explorer view mode keeps the structured canvas rendered across structured, flat, structured', async () => {
  installDom();
  try {
    let { createGraphExplorerViewController } = await import('../canvas/graph-explorer.js');
    let editor = await createGraph();
    let canvas = document.createElement('node-canvas');
    document.body.append(canvas);
    await settle();

    let flatGraph = {
      hidden: true,
      setAttribute() {},
      suspendLayout() {},
      resumeLayout() {},
    };
    let controller = createGraphExplorerViewController({
      mode: 'structured',
      structuredCanvas: canvas,
      flatGraph,
      structuredEditor: editor,
      refresh: false,
    });
    await settle();
    canvas.setNodePosition('a', 10, 20);
    canvas.setNodePosition('b', 300, 20);
    assert.deepEqual(renderedNodeIds(canvas), ['a', 'b', 'c']);

    controller.setMode('flat');
    await settle();
    assert.deepEqual(renderedNodeIds(canvas), [], 'flat mode releases the structured DOM');

    controller.setMode('structured');
    await settle();
    assert.deepEqual(renderedNodeIds(canvas), ['a', 'b', 'c'], 'returning to structured renders the editor again');
    assert.deepEqual(canvas.getPositions().b, [300, 20], 'positions captured at suspend are restored');
    assert.equal(canvas._editor, editor);

    controller.setMode('flat');
    await settle();
    canvas.resumeLayout({ reason: 'workspace-active' });
    await settle();
    assert.deepEqual(renderedNodeIds(canvas), [], 'a workspace resume keeps the hidden canvas released');
    controller.setMode('structured');
    await settle();
    assert.deepEqual(renderedNodeIds(canvas), ['a', 'b', 'c'], 'a second round trip renders too');
  } finally {
    teardownDom();
  }
});

test('a host editor bound while released supersedes the suspended one and later resumes sync again', async () => {
  installDom();
  try {
    await import('../canvas/NodeCanvas/NodeCanvas.js');
    let first = await createGraph();
    let second = await createGraph();
    let canvas = document.createElement('node-canvas');
    document.body.append(canvas);
    await settle();
    canvas.setEditor(first);
    canvas.hidden = true;
    canvas.suspendLayout({ reason: 'view-mode-hidden', releaseDom: true });
    canvas.setEditor(second);
    canvas.hidden = false;
    canvas.resumeLayout({ reason: 'view-mode-active' });
    await settle();
    assert.equal(canvas._editor, second);
    assert.deepEqual(renderedNodeIds(canvas), ['a', 'b', 'c']);

    let synced = 0;
    let originalSync = canvas.syncPhantom.bind(canvas);
    canvas.syncPhantom = () => {
      synced += 1;
      originalSync();
    };
    canvas.suspendLayout({ reason: 'workspace-inactive' });
    canvas.resumeLayout({ reason: 'workspace-active' });
    assert.equal(synced, 1, 'resume syncs again once the host rebinds');
  } finally {
    teardownDom();
  }
});
