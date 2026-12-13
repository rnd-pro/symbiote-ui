import { acquireCurrentTestFileLock } from './test-lock.js';
await acquireCurrentTestFileLock(import.meta.url);

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseHTML } from 'linkedom';

class TestCSSStyleSheet {
  replaceSync(text) {
    this.cssText = text;
  }
}

let originalSetTimeout = globalThis.setTimeout;
let timers = new Set();
let installed = false;

function installDom() {
  if (installed) return;
  installed = true;
  let { window } = parseHTML('<!doctype html><html><body></body></html>');
  globalThis.requestAnimationFrame = (callback) => {
    let handle = originalSetTimeout(() => {
      timers.delete(handle);
      callback(Date.now());
    }, 0);
    timers.add(handle);
    return handle;
  };
  globalThis.cancelAnimationFrame = (handle) => {
    timers.delete(handle);
    clearTimeout(handle);
  };
  Object.assign(globalThis, {
    window,
    document: window.document,
    HTMLElement: window.HTMLElement,
    Element: window.Element,
    customElements: window.customElements,
    Node: window.Node,
    Event: window.Event,
    CustomEvent: window.CustomEvent,
    MutationObserver: window.MutationObserver,
    CSSStyleSheet: TestCSSStyleSheet,
    localStorage: {
      getItem: () => null,
      setItem: () => {},
    },
    getComputedStyle: window.getComputedStyle || (() => ({
      transitionDuration: '0s',
      animationDuration: '0s',
    })),
  });
  window.document.adoptedStyleSheets = [];
}

function teardownDom() {
  document.body.innerHTML = '';
  for (let handle of timers) clearTimeout(handle);
  timers.clear();
}

async function settle() {
  await Promise.resolve();
  await new Promise((resolve) => originalSetTimeout(resolve, 0));
}

async function createGraph() {
  let [{ NodeEditor, Node, Connection, Input, Output, Socket }] = await Promise.all([
    import('../core/index.js'),
    import('../canvas/NodeCanvas/NodeCanvas.js'),
  ]);
  let editor = new NodeEditor();
  let socket = new Socket('any');
  let nodes = ['a', 'b', 'c'].map((id) => {
    let node = new Node(id, { id });
    node.addOutput('out', new Output(socket, ''));
    node.addInput('in', new Input(socket, ''));
    editor.addNode(node);
    return node;
  });
  editor.addConnection(new Connection(nodes[0], 'out', nodes[1], 'in'));
  editor.addConnection(new Connection(nodes[1], 'out', nodes[2], 'in'));
  return editor;
}

function renderedNodeIds(canvas) {
  return [...canvas.querySelectorAll('graph-node')].map((el) => el.getAttribute('node-id')).sort();
}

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
