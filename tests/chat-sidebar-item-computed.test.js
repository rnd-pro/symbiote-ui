import { acquireCurrentTestFileLock } from './test-lock.js';
await acquireCurrentTestFileLock(import.meta.url);

// Computed state keys keep their `+` prefix in bindings, subscriptions and reads; a bare name is a different,
// never-updated key. The chat sidebar rows derive the expand control and the status icon from computed keys.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseHTML } from 'linkedom';

class TestCSSStyleSheet {
  replaceSync(text) {
    this.cssText = text;
  }
}

function installDom() {
  let { window } = parseHTML('<!doctype html><html><body></body></html>');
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
  });
  window.document.adoptedStyleSheets = [];
}

async function nextRenderTick() {
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

test('chat sidebar rows derive the expand control and the status icon from computed state', async () => {
  installDom();
  await import('../chat/ChatSidebarItem/ChatSidebarItem.js');

  let item = document.createElement('chat-sidebar-item');
  document.body.append(item);
  await nextRenderTick();
  assert.equal(item.hasAttribute('data-has-sub'), false);
  assert.equal(item.hasAttribute('data-has-status'), false);
  assert.equal(item.querySelector('.chat-status-icon').hidden, true);

  item.$ = {
    id: 'parent',
    name: 'Parent chat',
    statusKind: 'error',
    statusIcon: 'error',
    subChats: [
      {
        id: 'child',
        name: 'Child chat',
      },
    ],
  };
  await nextRenderTick();
  assert.equal(item.hasAttribute('data-has-sub'), true);
  assert.equal(item.hasAttribute('data-has-status'), true);
  assert.equal(item.querySelector('.chat-status-icon').hidden, false);

  let toggles = [];
  item.addEventListener('chat-sidebar-toggle', (event) => toggles.push(event.detail.expanded));
  item.querySelector('.chat-expand-icon').click();
  assert.equal(item.hasAttribute('data-expanded'), true);
  assert.deepEqual(toggles, [true]);

  let child = item.querySelector('chat-sidebar-sub-item');
  assert.ok(child, 'the sub chat row is rendered');
  await nextRenderTick();
  assert.equal(child.hasAttribute('data-has-sub'), false);
  assert.ok(child.querySelector('.chat-expand-icon').getAttribute('aria-label'), 'the sub row names its expand control');

  item.remove();
});
