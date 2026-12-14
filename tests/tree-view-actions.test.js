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
    MutationObserver: window.MutationObserver,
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
  globalThis.getComputedStyle = () => ({
    getPropertyValue: () => '',
  });
}

async function nextRenderTick() {
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

test('tree rows carry host actions that emit sn-tree-action without selecting the row', async () => {
  installDom();
  await import('../tree/TreeView/TreeView.js');

  let tree = document.createElement('sn-tree-view');
  document.body.append(tree);
  await nextRenderTick();
  tree.items = [
    {
      id: 'head',
      label: 'Head',
      actions: [
        {
          id: 'visibility',
          icon: 'visibility',
          label: 'Hide',
          pressed: true,
        },
      ],
    },
    {
      id: 'torso',
      label: 'Torso',
    },
  ];

  let rows = tree.querySelectorAll('.sn-tree-row');
  let button = rows[0].querySelector('.sn-tree-action');
  assert.equal(button.dataset.action, 'visibility');
  assert.equal(button.getAttribute('aria-label'), 'Hide');
  assert.equal(button.getAttribute('aria-pressed'), 'true');
  assert.equal(rows[1].querySelector('.sn-tree-actions').hidden, true);

  let events = [];
  tree.addEventListener('sn-tree-action', (event) => events.push(event.detail));
  tree.addEventListener('sn-tree-select', () => events.push('select'));
  button.click();
  assert.deepEqual(events.map((entry) => (typeof entry === 'string' ? entry : [entry.item.id, entry.action, entry.pressed])), [
    [
      'head',
      'visibility',
      true,
    ],
  ]);

  rows[1].click();
  assert.equal(events.at(-1), 'select');
  tree.remove();
});

test('the focused tree row and its actions hold the tab stop', async () => {
  let tree = document.createElement('sn-tree-view');
  document.body.append(tree);
  await nextRenderTick();
  let actions = [
    {
      id: 'visibility',
      icon: 'visibility',
      label: 'Hide',
    },
  ];
  tree.items = [
    {
      id: 'head',
      label: 'Head',
      actions,
    },
    {
      id: 'torso',
      label: 'Torso',
      actions,
    },
  ];

  let rows = [...tree.querySelectorAll('.sn-tree-row')];
  // linkedom reflects tabIndex to the attribute but does not read it back.
  let tabStops = () => rows.map((row) => [
    row.getAttribute('tabindex'),
    row.querySelector('.sn-tree-action').getAttribute('tabindex'),
  ]);
  assert.deepEqual(tabStops(), [
    [
      '0',
      '0',
    ],
    [
      '-1',
      '-1',
    ],
  ]);
  rows[1].dispatchEvent(new window.Event('focusin', { bubbles: true }));
  assert.deepEqual(tabStops(), [
    [
      '-1',
      '-1',
    ],
    [
      '0',
      '0',
    ],
  ]);
  tree.remove();
});

test('a branch toggle stays out of the tab order and the accessibility tree', async () => {
  let tree = document.createElement('sn-tree-view');
  document.body.append(tree);
  await nextRenderTick();
  tree.items = [
    {
      id: 'body',
      label: 'Body',
      children: [
        {
          id: 'arm',
          label: 'Arm',
        },
      ],
    },
  ];

  let row = tree.querySelector('.sn-tree-row');
  let toggle = row.querySelector('.sn-tree-toggle');
  assert.equal(toggle.getAttribute('aria-hidden'), 'true');
  assert.equal(toggle.getAttribute('tabindex'), '-1');
  assert.equal(row.getAttribute('aria-expanded'), 'false');
  let arrowRight = new window.Event('keydown', { bubbles: true });
  arrowRight.key = 'ArrowRight';
  row.dispatchEvent(arrowRight);
  assert.equal(tree.querySelector('.sn-tree-row').getAttribute('aria-expanded'), 'true');
  tree.remove();
});

test('project tabs hide their add button on request', async () => {
  installDom();
  await import('../layout/ProjectTabs/ProjectTabs.js');

  let tabs = document.createElement('project-tabs');
  tabs.setAttribute('hide-add', '');
  document.body.append(tabs);
  await nextRenderTick();
  assert.equal(tabs.querySelector('.tab-add').hidden, true);

  let plain = document.createElement('project-tabs');
  document.body.append(plain);
  await nextRenderTick();
  assert.equal(plain.querySelector('.tab-add').hidden, false);
});
