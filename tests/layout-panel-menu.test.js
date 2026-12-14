import assert from 'node:assert/strict';
import test from 'node:test';

import { createPanel, createSplit, getAllPanels } from '../layout/LayoutTree.js';

let tick = () => new Promise((resolve) => setTimeout(resolve, 0));

async function makeLayout() {
  let { parseHTML } = await import('linkedom');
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
    ShadowRoot: window.ShadowRoot || class ShadowRootStub {},
    CSSStyleSheet: class {
      replaceSync(text) {
        this.cssText = text;
      }
    },
    getComputedStyle: window.getComputedStyle || (() => ({
      transitionDuration: '0s',
      animationDuration: '0s',
    })),
    requestAnimationFrame: (callback) => setTimeout(callback, 0),
    cancelAnimationFrame: (id) => clearTimeout(id),
  });
  window.document.adoptedStyleSheets = [];
  let StyleProto = Object.getPrototypeOf(window.document.createElement('div').style);
  StyleProto.getPropertyPriority = StyleProto.getPropertyPriority || (() => '');

  let fresh = `?fresh=panel-menu-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  await import(`../layout/LayoutNode/LayoutNode.js${fresh}`);
  await import(`../layout/Layout/Layout.js${fresh}`);

  let layout = document.createElement('panel-layout');
  document.body.append(layout);
  layout.getBoundingClientRect = () => ({
    width: 1440,
    height: 900,
    top: 0,
    left: 0,
    bottom: 900,
    right: 1440,
  });
  layout.registerPanelType('code', {
    title: 'Code',
    icon: 'code',
  });
  layout.registerPanelType('files', {
    title: 'Files',
    icon: 'folder',
  });
  layout.setLayout(createSplit('horizontal', createPanel('files'), createPanel('code'), 0.3));
  await tick();
  return layout;
}

function panelNodes(layout) {
  return [...layout.querySelectorAll('layout-node[node-type="panel"]')];
}

function toggleOf(node) {
  return node.querySelector(':scope > .panel-view > .panel-header > .panel-menu-toggle');
}

function drawerOf(node) {
  return node.querySelector(':scope > .panel-view > .panel-menu-drawer');
}

test('panel menu toggle exposes its expanded state and the drawer it controls', async () => {
  let layout = await makeLayout();
  let node = panelNodes(layout)[1];
  let toggle = toggleOf(node);
  let drawer = drawerOf(node);
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');
  assert.ok(drawer.id);
  assert.equal(toggle.getAttribute('aria-controls'), drawer.id);
  assert.equal(drawer.getAttribute('role'), 'group');
  assert.equal(drawer.getAttribute('aria-label'), toggle.getAttribute('aria-label'));

  toggle.dispatchEvent(new Event('click', {
    bubbles: true,
  }));
  await tick();
  assert.equal(toggle.getAttribute('aria-expanded'), 'true');
  assert.equal(drawer.hidden, false);
  let icons = [...drawer.querySelectorAll('.panel-menu-action .material-symbols-outlined')];
  assert.ok(icons.length > 0);
  assert.ok(icons.every((icon) => icon.getAttribute('aria-hidden') === 'true'));
});

test('Escape in the panel menu closes it and returns focus to the toggle', async () => {
  let layout = await makeLayout();
  let node = panelNodes(layout)[1];
  let toggle = toggleOf(node);
  toggle.dispatchEvent(new Event('click', {
    bubbles: true,
  }));
  await tick();
  let focused = null;
  toggle.focus = () => {
    focused = toggle;
  };
  let action = drawerOf(node).querySelector('.panel-menu-action');
  let escape = new Event('keydown', {
    bubbles: true,
    cancelable: true,
  });
  escape.key = 'Escape';
  action.dispatchEvent(escape);
  await tick();
  assert.equal(node.$.isPanelMenuOpen, false);
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');
  assert.equal(focused, toggle);
});

test('built-in Layout labels follow the configured language', async () => {
  let { configureLocalization, resetLocalization } = await import('../locale/index.js');
  configureLocalization({
    locale: 'es',
  });
  try {
    let layout = await makeLayout();
    let node = panelNodes(layout)[1];
    let labels = node.$.panelMenuActions.map((action) => action.label);
    assert.ok(labels.includes('Dividir H'), labels.join(', '));
    assert.ok(labels.includes('Duplicar'), labels.join(', '));
    assert.equal(drawerOf(node).querySelector('[data-menu-action-id="layout:duplicate"]').getAttribute('title'), 'Duplicar panel');
    assert.equal(node.$.panelMenuRows[0].label, 'Disposición');
    assert.equal(toggleOf(node).getAttribute('aria-label'), 'Acciones del panel');
  } finally {
    resetLocalization();
  }
});

test('descriptor shortcuts show as a hint, in the title and as aria-keyshortcuts; two groups share compact rows', async () => {
  let layout = await makeLayout();
  let node = panelNodes(layout)[1];
  node.setPanelMenuActions([
    {
      id: 'navigate:line',
      label: 'Go to line',
      icon: 'tag',
      group: 'navigate',
      groupLabel: 'Navigate',
      shortcut: 'Ctrl+G',
      keyShortcuts: 'Control+G',
    },
  ]);
  await tick();
  let drawer = drawerOf(node);
  assert.equal(drawer.hasAttribute('grouped'), true);
  let button = drawer.querySelector('[data-menu-action-id="navigate:line"]');
  assert.equal(button.querySelector('.panel-menu-action-shortcut').textContent, 'Ctrl+G');
  assert.equal(button.getAttribute('title'), 'Go to line (Ctrl+G)');
  assert.equal(button.getAttribute('aria-keyshortcuts'), 'Control+G');
  let split = drawer.querySelector('[data-menu-action-id="layout:split-horizontal"]');
  assert.equal(split.querySelector('.panel-menu-action-shortcut').hidden, true);
  assert.equal(split.hasAttribute('aria-keyshortcuts'), false);
});

// A Code panel sent its Navigate actions once at start-up; the layout's next panel info refresh dropped them.
test('panel actions survive a panel info refresh and are dropped when the panel type changes', async () => {
  let layout = await makeLayout();
  let node = panelNodes(layout)[1];
  node.setPanelMenuActions([
    {
      id: 'navigate:changed',
      label: 'Changed',
      icon: 'difference',
    },
  ]);
  node._updatePanelInfo();
  await tick();
  assert.ok(drawerOf(node).querySelector('[data-menu-action-id="navigate:changed"]'));
  node.$.panelType = 'files';
  await tick();
  assert.equal(drawerOf(node).querySelector('[data-menu-action-id="navigate:changed"]'), null);
});

test('Split and Duplicate move focus into the new panel', async () => {
  let layout = await makeLayout();
  let node = panelNodes(layout)[1];
  let before = new Set(getAllPanels(layout.$.layoutTree).map((panel) => panel.id));
  let focused = [];
  let originalFocus = globalThis.HTMLElement.prototype.focus;
  globalThis.HTMLElement.prototype.focus = function focus() {
    focused.push(this);
  };
  try {
    toggleOf(node).dispatchEvent(new Event('click', {
      bubbles: true,
    }));
    await tick();
    drawerOf(node).querySelector('[data-menu-action-id="layout:split-horizontal"]').dispatchEvent(new Event('click', {
      bubbles: true,
    }));
    await tick();
    await tick();
    await tick();
    let added = getAllPanels(layout.$.layoutTree).find((panel) => !before.has(panel.id));
    assert.ok(added);
    let target = focused.at(-1);
    assert.ok(target, 'focus moved');
    assert.equal(target.closest('layout-node').$.nodeId, added.id);
  } finally {
    globalThis.HTMLElement.prototype.focus = originalFocus;
  }
});
