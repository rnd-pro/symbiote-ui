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
// In a browser globalThis is the window; components that listen on globalThis reach it here too.
globalThis.addEventListener = (...args) => window.addEventListener(...args);
globalThis.removeEventListener = (...args) => window.removeEventListener(...args);

await import('../layout/PanelMenu/PanelMenu.js');
await import('../board/KanbanBoard/KanbanBoard.js');
await import('../navigation/QuickOpen/QuickOpen.js');
await import('../layout/ProjectTabs/ProjectTabs.js');
await import('../canvas/GraphTabs/GraphTabs.js');

const DESTRUCTION_WAIT_MS = 150;
const PANEL_MENU_ITEMS = [
  {
    type: 'files',
    title: 'Files',
    icon: 'folder',
  },
];

/**
 * Counts the listeners currently attached to a target, by event type.
 * @param {EventTarget} target
 * @returns {{ count: (type: string) => number, restore: () => void }}
 */
function trackListeners(target) {
  let active = new Map();
  let add = target.addEventListener;
  let remove = target.removeEventListener;
  target.addEventListener = function (type, listener, options) {
    if (!active.has(type)) active.set(type, new Set());
    active.get(type).add(listener);
    return add.call(this, type, listener, options);
  };
  target.removeEventListener = function (type, listener, options) {
    active.get(type)?.delete(listener);
    return remove.call(this, type, listener, options);
  };
  return {
    count: (type) => active.get(type)?.size || 0,
    restore: () => {
      target.addEventListener = add;
      target.removeEventListener = remove;
    },
  };
}

/**
 * Moves a node the way a layout move does: out of the document and back in the same task.
 * @param {Element} node
 * @param {Element} parent
 */
function moveWithinLayout(node, parent) {
  node.remove();
  parent.appendChild(node);
}

/**
 * @param {string} type
 * @param {Record<string, unknown>} fields
 */
function eventWith(type, fields) {
  let event = new Event(type, {
    bubbles: true,
    cancelable: true,
  });
  for (let [key, value] of Object.entries(fields)) {
    Object.defineProperty(event, key, {
      value,
    });
  }
  return event;
}

function waitForDestruction() {
  return new Promise((resolve) => setTimeout(resolve, DESTRUCTION_WAIT_MS));
}

function mountHost() {
  let host = document.createElement('div');
  document.body.appendChild(host);
  return host;
}

test('panel-menu leaves no document listener when hidden before its deferred bind', async () => {
  let documentListeners = trackListeners(document);
  try {
    let menu = document.createElement('panel-menu');
    mountHost().appendChild(menu);
    await settle();
    menu.show(0, 0, 'panel-1', 'files', PANEL_MENU_ITEMS);
    menu.hide();
    await settle();
    assert.equal(documentListeners.count('pointerdown'), 0);
  } finally {
    documentListeners.restore();
    teardownDom();
  }
});

test('panel-menu keeps outside clicks across a layout move and runs its destroy teardown after removal', async () => {
  let documentListeners = trackListeners(document);
  try {
    let host = mountHost();
    let menu = document.createElement('panel-menu');
    host.appendChild(menu);
    await settle();

    menu.show(0, 0, 'panel-1', 'files', PANEL_MENU_ITEMS);
    await settle();
    moveWithinLayout(menu, host);
    await waitForDestruction();
    document.body.dispatchEvent(eventWith('pointerdown', {}));
    assert.equal(menu.$.visible, false, 'an outside click still closes the menu after a layout move');

    menu.show(0, 0, 'panel-1', 'files', PANEL_MENU_ITEMS);
    await settle();
    assert.equal(documentListeners.count('pointerdown'), 1);
    menu.remove();
    await waitForDestruction();
    assert.equal(menu.allSubs.size, 0, 'destroy releases the state subscriptions');
    assert.equal(documentListeners.count('pointerdown'), 0, 'destroy removes the document listener');
  } finally {
    documentListeners.restore();
    teardownDom();
  }
});

test('sn-kanban-board keeps its window resize sync across a layout move and drops it on destroy', async () => {
  let windowListeners = trackListeners(window);
  try {
    let host = mountHost();
    let board = document.createElement('sn-kanban-board');
    host.appendChild(board);
    await settle();
    assert.equal(windowListeners.count('resize'), 1);

    moveWithinLayout(board, host);
    await waitForDestruction();
    assert.equal(windowListeners.count('resize'), 1, 'resize sync survives a layout move');

    board.remove();
    await waitForDestruction();
    assert.equal(windowListeners.count('resize'), 0, 'destroy removes the resize listener');
  } finally {
    windowListeners.restore();
    teardownDom();
  }
});

test('quick-open keeps its keyboard shortcut across a layout move and drops it on destroy', async () => {
  let documentListeners = trackListeners(document);
  try {
    let host = mountHost();
    let quickOpen = document.createElement('quick-open');
    host.appendChild(quickOpen);
    await settle();

    moveWithinLayout(quickOpen, host);
    await waitForDestruction();
    document.dispatchEvent(eventWith('keydown', {
      key: 'k',
      ctrlKey: true,
      metaKey: false,
    }));
    assert.equal(quickOpen.$.visible, true, 'Ctrl+K opens the moved quick open');

    quickOpen.remove();
    await waitForDestruction();
    assert.equal(documentListeners.count('keydown'), 0, 'destroy removes the document shortcut');
  } finally {
    documentListeners.restore();
    teardownDom();
  }
});

test('project-tabs keeps wheel scrolling of its tab strip across a layout move', async () => {
  try {
    let host = mountHost();
    let tabs = document.createElement('project-tabs');
    host.appendChild(tabs);
    await settle();
    let bar = tabs.ref.bar;
    Object.defineProperty(bar, 'scrollWidth', {
      value: 600,
    });
    Object.defineProperty(bar, 'clientWidth', {
      value: 200,
    });
    Object.defineProperty(bar, 'scrollLeft', {
      value: 0,
      writable: true,
    });

    moveWithinLayout(tabs, host);
    await waitForDestruction();
    bar.dispatchEvent(eventWith('wheel', {
      deltaX: 0,
      deltaY: 40,
    }));
    assert.equal(bar.scrollLeft, 40, 'a vertical wheel scrolls the strip after a layout move');
  } finally {
    teardownDom();
  }
});

test('graph-tabs closes a tab from its close button', async () => {
  try {
    let host = mountHost();
    let graphTabs = document.createElement('graph-tabs');
    host.appendChild(graphTabs);
    await settle();
    let closed = [];
    graphTabs.setCallbacks({
      onSwitch: () => {},
      onAdd: () => null,
      onClose: (id) => closed.push(id),
    });
    graphTabs.addTab('page-1', 'Page 1');
    graphTabs.addTab('page-2', 'Page 2');
    await settle();

    let closeButton = graphTabs.querySelector('tab-item .tab-close');
    assert.ok(closeButton, 'items render a close button');
    closeButton.dispatchEvent(eventWith('click', {}));
    assert.deepEqual(graphTabs.tabs.map((tab) => tab.id), ['page-2']);
    assert.deepEqual(closed, ['page-1']);
    assert.equal(graphTabs.activeTab, 'page-2', 'closing does not switch through the tab click handler');
  } finally {
    teardownDom();
  }
});
