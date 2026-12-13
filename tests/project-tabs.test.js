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
    KeyboardEvent: window.KeyboardEvent ?? window.Event,
    CSSStyleSheet: TestCSSStyleSheet,
  });
  window.document.adoptedStyleSheets = [];
  Object.defineProperty(window.HTMLElement.prototype, 'adoptedStyleSheets', {
    configurable: true,
    get() {
      return this.__symbioteSsrSheets || [];
    },
    set(value) {
      this.__symbioteSsrSheets = value;
    },
  });
}

async function nextTick() {
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

installDom();
let { ProjectTabs, normalizeTabBadges, moveTabWithinGroup } = await import('../layout/ProjectTabs/ProjectTabs.js');

async function mountTabs() {
  let el = document.createElement('project-tabs');
  document.body.append(el);
  await nextTick();
  return el;
}

function items(el) {
  return [...el.querySelectorAll('project-tab-item')];
}

test('normalizeTabBadges hides zero counts and keeps dot badges without a count', () => {
  let badges = normalizeTabBadges([
    {
      kind: 'running',
      count: 2,
      label: '2 running',
    },
    {
      kind: 'decision',
      count: 0,
      label: 'none',
    },
    {
      kind: 'error',
      count: 1,
      label: '1 error',
    },
    {
      kind: 'unseen',
      label: 'New results',
    },
    {
      kind: 'unseen',
      count: 0,
    },
  ]);
  assert.deepEqual(badges.map((badge) => [badge.kind, badge.variant, badge.dot, badge.count]), [
    ['running', 'neutral', false, 2],
    ['error', 'error', false, 1],
    ['unseen', 'neutral', true, null],
  ]);
  assert.deepEqual(normalizeTabBadges(null), []);
});

test('moveTabWithinGroup keeps pinned and unpinned tabs apart', () => {
  let tabs = [
    {
      id: 'p1',
      pinned: true,
    },
    {
      id: 'a',
    },
    {
      id: 'b',
    },
  ];
  assert.deepEqual(moveTabWithinGroup(tabs, 'b', 1), ['p1', 'b', 'a']);
  assert.deepEqual(moveTabWithinGroup(tabs, 'b', 0), ['p1', 'b', 'a'], 'an unpinned tab stops after the pinned group');
  assert.equal(moveTabWithinGroup(tabs, 'p1', 2), null, 'a pinned tab stays in the pinned group');
  assert.equal(moveTabWithinGroup(tabs, 'missing', 0), null);
});

test('project-tabs renders closeable, pinned and badge state from host data', async () => {
  assert.equal(typeof ProjectTabs, 'function');
  let el = await mountTabs();
  el.setTabs([
    {
      id: 'a',
      name: 'Shop API',
      title: 'Shop API (/repos/shop-api)',
      closeable: true,
      badges: [
        {
          kind: 'running',
          count: 1,
          label: '1 running',
        },
        {
          kind: 'decision',
          count: 0,
          label: 'no decisions',
        },
        {
          kind: 'unseen',
          label: 'New results',
        },
      ],
    },
    {
      id: 'b',
      name: 'Docs',
      closeable: true,
      pinned: true,
    },
  ], 'a');
  await nextTick();

  let [first, second] = items(el);
  assert.equal(first.getAttribute('data-tab-id'), 'b', 'pinned tabs come first');
  assert.equal(first.hasAttribute('pinned'), true);
  assert.equal(first.querySelector('.tab-close').hasAttribute('hidden'), true, 'a pinned tab cannot be closed');
  assert.equal(second.querySelector('.tab-close').hasAttribute('hidden'), false, 'closeable tabs show their close button');
  assert.equal(second.getAttribute('title'), 'Shop API (/repos/shop-api)');
  assert.equal(first.getAttribute('title'), 'Docs', 'the name is the default tooltip');

  let badges = [...second.querySelectorAll('.tab-badges > *')];
  assert.deepEqual(badges.map((node) => node.getAttribute('data-kind')), ['running', 'unseen']);
  assert.equal(badges[0].getAttribute('variant'), 'neutral');
  assert.equal(badges[0].textContent, '1');
  assert.equal(badges[0].getAttribute('aria-label'), '1 running');
  assert.equal(badges[1].className, 'tab-dot');
  assert.equal(first.querySelector('.tab-badges').hasAttribute('hidden'), true, 'no badges, no container');
  el.remove();
});

test('project-tabs emits close, reorder and menu intents', async () => {
  let el = await mountTabs();
  el.setTabs([
    {
      id: 'a',
      name: 'A',
      closeable: true,
    },
    {
      id: 'b',
      name: 'B',
      closeable: true,
    },
  ], 'a');
  await nextTick();
  let events = [];
  for (let type of ['project-tabs-close', 'project-tabs-reorder', 'project-tabs-menu', 'project-tabs-select']) {
    el.addEventListener(type, (event) => events.push([type, event.detail]));
  }

  items(el)[1].querySelector('.tab-close').click();
  assert.deepEqual(events.shift(), ['project-tabs-close', { id: 'b' }]);

  let item = items(el)[0];
  item.focus();
  let altRight = new window.Event('keydown', { bubbles: true });
  Object.assign(altRight, {
    key: 'ArrowRight',
    altKey: true,
    preventDefault() {},
  });
  Object.defineProperty(document, 'activeElement', {
    configurable: true,
    get: () => item,
  });
  el.dispatchEvent(altRight);
  assert.deepEqual(events.shift(), ['project-tabs-reorder', { id: 'a', order: ['b', 'a'] }]);
  await nextTick();
  assert.deepEqual(items(el).map((node) => node.getAttribute('data-tab-id')), ['b', 'a'], 'the strip reorders at once');

  let menu = new window.Event('contextmenu', { bubbles: true });
  Object.assign(menu, {
    clientX: 10,
    clientY: 20,
    preventDefault() {},
  });
  items(el)[0].dispatchEvent(menu);
  assert.deepEqual(events.shift(), ['project-tabs-menu', { id: 'b', pinned: false, x: 10, y: 20 }]);
  delete document.activeElement;
  el.remove();
});

test('project-tabs shows the list control only when the host asks for it', async () => {
  let hidden = await mountTabs();
  assert.equal(hidden.querySelector('.tab-list').hasAttribute('hidden'), true);
  hidden.remove();

  let el = document.createElement('project-tabs');
  el.setAttribute('show-list', '');
  document.body.append(el);
  await nextTick();
  el.setTabs([], null, { listTitle: 'Projects' });
  await nextTick();
  let button = el.querySelector('.tab-list');
  assert.equal(button.hasAttribute('hidden'), false);
  assert.equal(button.getAttribute('aria-label'), 'Projects');
  let detail = null;
  el.addEventListener('project-tabs-list', (event) => {
    detail = event.detail;
  });
  button.click();
  assert.equal(detail?.anchor, button);
  el.remove();
});
