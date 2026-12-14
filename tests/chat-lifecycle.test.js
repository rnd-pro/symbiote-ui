import { acquireCurrentTestFileLock } from './test-lock.js';
await acquireCurrentTestFileLock(import.meta.url);

import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  installDom,
  settle,
  teardownDom,
} from './helpers/node-canvas-dom.js';

installDom();

class TestObserver {
  static active = new Set();

  constructor(callback) {
    this.callback = callback;
    this.targets = new Set();
  }

  observe(target) {
    this.targets.add(target);
    TestObserver.active.add(this);
  }

  disconnect() {
    this.targets.clear();
    TestObserver.active.delete(this);
  }

  static observing(target) {
    return [...TestObserver.active].some((observer) => observer.targets.has(target));
  }
}

globalThis.IntersectionObserver = class extends TestObserver {};
globalThis.ResizeObserver = class extends TestObserver {};

await import('../chat/ChatTranscript/ChatTranscript.js');
await import('../chat/ChatSidebar/ChatSidebar.js');
await import('../chat/ChatWorkspace/ChatWorkspace.js');

/**
 * Moves a node the way a layout move does: out of the document and back in the same task.
 * @param {Element} node
 * @param {Element} parent
 */
function moveWithinLayout(node, parent) {
  node.remove();
  parent.appendChild(node);
}

test('chat transcript keeps its older-page sentinel across a layout move and releases it on destroy', async () => {
  let host = document.createElement('div');
  document.body.appendChild(host);
  let transcript = document.createElement('chat-transcript');
  host.appendChild(transcript);
  await settle();
  let sentinel = transcript.ref.topSentinel;
  assert.ok(TestObserver.observing(sentinel), 'observed after the first connection');

  moveWithinLayout(transcript, host);
  await settle();
  assert.ok(TestObserver.observing(sentinel), 'observed after a layout move');

  transcript.remove();
  transcript.destroy();
  assert.equal(TestObserver.observing(sentinel), false, 'released on destroy');
  teardownDom();
});

test('chat sidebar keeps watching its shell width across a layout move and stops when removed', async () => {
  let shell = document.createElement('div');
  shell.className = 'chat-shell';
  document.body.appendChild(shell);
  let sidebar = document.createElement('chat-sidebar-shell');
  shell.appendChild(sidebar);
  await settle();
  assert.ok(TestObserver.observing(shell), 'observed after the first connection');

  moveWithinLayout(sidebar, shell);
  await settle();
  assert.ok(TestObserver.observing(shell), 'observed after a layout move');

  sidebar.remove();
  assert.equal(TestObserver.observing(shell), false, 'released when removed');
  teardownDom();
});

test('chat workspace keeps chats set before it is connected', async () => {
  let workspace = document.createElement('chat-workspace');
  workspace.setWorkspaceState({
    chats: [
      {
        id: 'chat-a',
        title: 'First chat',
      },
    ],
    activeChatId: 'chat-a',
  });
  document.body.appendChild(workspace);
  await settle();
  await settle();

  let sidebar = workspace.getSidebar();
  let ids = (sidebar.$.chats || []).map((item) => item.id);
  assert.deepEqual(ids, ['chat-a']);
  teardownDom();
});

test('chat elements do not declare the unused static isoMode flag', async () => {
  for (let tag of ['chat-transcript', 'chat-sidebar-shell', 'chat-workspace']) {
    let ElementClass = customElements.get(tag);
    assert.equal(Object.hasOwn(ElementClass, 'isoMode'), false, tag);
  }
});
