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
    MutationObserver: window.MutationObserver,
    CSSStyleSheet: TestCSSStyleSheet,
    getComputedStyle: () => ({
      transitionDuration: '0s',
    }),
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

function keydown(target, key) {
  let event = new window.Event('keydown', {
    bubbles: true,
    cancelable: true,
  });
  event.key = key;
  target.dispatchEvent(event);
  return event;
}

installDom();
await import('../layout/LayoutSidebar/LayoutSidebar.js');
let { createSectionRegistry } = await import('../layout/LayoutRouter/SectionRegistry.js');

async function mountSidebar() {
  let el = document.createElement('layout-sidebar');
  el.routerSync = false;
  el.setAttribute('heading', 'Workspace A');
  el.setAttribute('pinned-label', 'Shared');
  document.body.append(el);
  await nextTick();
  el.setSections([
    { id: 'chats', icon: 'forum', label: 'Chats' },
    { id: 'board', icon: 'view_kanban', label: 'Board' },
  ]);
  el.setPinnedSections([
    { id: 'groups', icon: 'groups', label: 'Groups' },
    { id: 'settings', icon: 'settings', label: 'Settings' },
  ]);
  await nextTick();
  return el;
}

function sectionIds(container) {
  return [...container.querySelectorAll('sidebar-section')].map((item) => item.dataset.sectionId);
}

test('section registry keeps a host group and filters by it', () => {
  let registry = createSectionRegistry();
  registry.registerSection('chats', { label: 'Chats', order: 1, scope: 'home' });
  registry.registerSection('groups', { label: 'Groups', order: 2, scope: 'home', group: 'shared' });

  assert.equal(registry.getSection('chats').group, '');
  assert.equal(registry.getSection('groups').group, 'shared');
  assert.deepEqual(registry.getSections({ group: 'shared' }).map((section) => section.id), ['groups']);
  assert.deepEqual(registry.getSections({ scope: 'home', group: '' }).map((section) => section.id), ['chats']);
});

test('layout sidebar renders a host heading and a pinned group after the main list in one scroll area', async () => {
  let el = await mountSidebar();
  let scroll = el.querySelector('.sb-scroll');

  assert.deepEqual([...scroll.children].map((child) => child.className), ['sb-heading', 'sb-sections', 'sb-pinned']);
  assert.equal(el.querySelector('.sb-pinned-sections').parentElement, el.querySelector('.sb-pinned'));
  assert.equal(el.querySelector('.sb-heading').textContent, 'Workspace A');
  assert.deepEqual(sectionIds(el.querySelector('.sb-sections')), ['chats', 'board']);
  assert.deepEqual(sectionIds(el.querySelector('.sb-pinned-sections')), ['groups', 'settings']);
  assert.equal(el.querySelector('.sb-pinned').hasAttribute('hidden'), false);
  assert.equal(el.querySelector('.sb-pinned-label').textContent, 'Shared');
  assert.equal(el.querySelector('.sb-pinned-toggle').getAttribute('aria-label'), 'Shared');

  el.setAttribute('heading', 'Workspace B');
  await nextTick();
  assert.equal(el.querySelector('.sb-heading').textContent, 'Workspace B');

  el.setPinnedSections([]);
  await nextTick();
  assert.equal(el.querySelector('.sb-pinned').hasAttribute('hidden'), true);
  el.remove();
});

test('layout sidebar pinned header collapses the group and reports it; the host can restore it silently', async () => {
  let el = await mountSidebar();
  let toggle = el.querySelector('.sb-pinned-toggle');
  let reported = [];
  el.addEventListener('sidebar-pinned-toggle', (event) => reported.push(event.detail.collapsed));

  assert.equal(toggle.getAttribute('aria-expanded'), 'true');
  toggle.click();
  assert.equal(el.hasAttribute('pinned-collapsed'), true);
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');
  toggle.click();
  assert.deepEqual(reported, [true, false]);

  el.setPinnedCollapsed(true);
  assert.equal(el.hasAttribute('pinned-collapsed'), true);
  assert.deepEqual(reported, [true, false]);
  el.remove();
});

test('layout sidebar marks the active section in either group and selects it from the keyboard', async () => {
  let el = await mountSidebar();
  let selected = [];
  el.addEventListener('sidebar-section-select', (event) => {
    event.preventDefault();
    selected.push(event.detail.sectionId);
  });

  el.setActiveSection('groups');
  await nextTick();
  let groups = el.querySelector('.sb-pinned-sections sidebar-section[data-section-id="groups"]');
  let groupsItem = groups.querySelector('.sec-item');
  assert.equal(groups.hasAttribute('data-active'), true);
  assert.equal(groupsItem.getAttribute('aria-current'), 'page');
  assert.equal(groupsItem.getAttribute('tabindex'), '0');
  assert.equal(groupsItem.getAttribute('role'), 'link');

  let board = el.querySelector('.sb-sections sidebar-section[data-section-id="board"] .sec-item');
  assert.equal(keydown(board, 'Enter').defaultPrevented, true);
  keydown(groupsItem, ' ');
  assert.deepEqual(selected, ['board', 'groups']);
  assert.equal(board.hasAttribute('aria-current'), false);
  el.remove();
});

test('layout sidebar arrow keys move the focus across both groups', async () => {
  let el = await mountSidebar();
  let items = [...el.querySelectorAll('.sec-item')];
  let focused = [];
  for (let item of items) item.focus = () => focused.push(item.dataset.sectionId);

  keydown(items[1], 'ArrowDown');
  keydown(items[2], 'ArrowUp');
  keydown(items[0], 'End');
  keydown(items[3], 'Home');
  keydown(items[3], 'ArrowDown');
  assert.deepEqual(focused, ['groups', 'board', 'settings', 'chats', 'settings']);
  el.remove();
});

test('layout sidebar reorders and hides pinned sections inside their own group', async () => {
  let el = await mountSidebar();

  el.moveSection(0, 1, 'pinnedSections');
  assert.deepEqual(el.$.pinnedSections.map((section) => section.sectionId), ['settings', 'groups']);
  assert.deepEqual(el.$.sections.map((section) => section.sectionId), ['chats', 'board']);

  el.toggleVisibility('settings');
  assert.equal(el.$.pinnedSections[0].isVisible, false);

  el.resetConfig();
  assert.deepEqual(el.$.pinnedSections.map((section) => [section.sectionId, section.isVisible]), [['groups', true], ['settings', true]]);
  el.remove();
});
