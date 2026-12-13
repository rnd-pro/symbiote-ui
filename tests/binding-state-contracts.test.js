import { acquireCurrentTestFileLock } from './test-lock.js';
await acquireCurrentTestFileLock(import.meta.url);

// Regressions for binding and state contracts: one binding map per element, state written before
// connection and state proxy key checks.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseHTML } from 'linkedom';

class TestCSSStyleSheet {
  replaceSync(text) {
    this.cssText = text;
  }
}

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

let { default: Symbiote, html } = await import('@symbiotejs/symbiote');
await import('../display/SourceEditor/SourceEditor.js');
await import('../navigation/QuickOpen/QuickOpen.js');
await import('../list/ListItem/ListItem.js');
let { setupTreePanel } = await import('../ui/host-adapters.js');

async function nextRenderTick() {
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

async function mount(tagName) {
  let element = document.createElement(tagName);
  document.body.append(element);
  await nextRenderTick();
  return element;
}

test('source-editor keeps its input handlers next to the property bindings', async () => {
  let editor = await mount('source-editor');
  let textarea = editor.querySelector('textarea');
  assert.equal(typeof textarea.oninput, 'function');
  assert.equal(typeof textarea.onkeydown, 'function');
  assert.equal(textarea.hasAttribute('bind'), false, 'every binding is processed');

  let inputs = [];
  editor.addEventListener('source-editor-input', () => inputs.push(true));
  textarea.value = 'changed';
  textarea.oninput(new window.Event('input'));
  assert.equal(inputs.length, 1);
  editor.remove();
});

test('quick-open result list keeps its click handler next to the results binding', async () => {
  let quickOpen = await mount('quick-open');
  let results = quickOpen.querySelector('.qo-results');
  assert.equal(typeof results.onclick, 'function');
  assert.equal(results.hasAttribute('bind'), false, 'every binding is processed');
  quickOpen.remove();
});

test('sn-list-item keeps data set before it is connected', async () => {
  let item = document.createElement('sn-list-item');
  item.setItem({
    id: 'detached',
    label: 'Detached label',
    description: 'Detached description',
    disabled: true,
  });
  document.body.append(item);
  await nextRenderTick();
  assert.equal(item.querySelector('.sn-list-item-label').textContent, 'Detached label');
  assert.equal(item.querySelector('.sn-list-item-description').textContent, 'Detached description');
  assert.equal(item.$.item.id, 'detached');
  assert.equal(item.hasAttribute('disabled'), true);
  item.remove();
});

test('sn-list-item keeps author attributes through initialization', async () => {
  let host = document.createElement('div');
  host.innerHTML = '<sn-list-item selected disabled></sn-list-item>';
  document.body.append(host);
  await nextRenderTick();
  let item = host.querySelector('sn-list-item');
  assert.equal(item.hasAttribute('selected'), true);
  assert.equal(item.hasAttribute('disabled'), true);
  assert.equal(item.$.disabled, true);
  host.remove();
});

class TreeFilterHost extends Symbiote {
  init$ = {
    filterText: '',
  };
}
TreeFilterHost.template = html`<div ref="panel"></div>`;
TreeFilterHost.reg('test-tree-filter-host');

test('setupTreePanel stores the panel filter in a host state key', async () => {
  let host = await mount('test-tree-filter-host');
  let panel = host.ref.panel;
  panel.setItems = () => {};
  let filters = [];
  setupTreePanel(host, {
    onFilter: (text) => filters.push(text),
  });
  panel.dispatchEvent(new CustomEvent('sn-tree-panel-filter', {
    detail: {
      filterText: 'module-1',
    },
  }));
  assert.equal(host.$.filterText, 'module-1');
  assert.deepEqual(filters, ['module-1']);
  host.remove();
});
