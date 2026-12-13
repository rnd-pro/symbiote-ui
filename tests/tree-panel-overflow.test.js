import { acquireCurrentTestFileLock } from './test-lock.js';
await acquireCurrentTestFileLock(import.meta.url);

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { parseHTML } from 'linkedom';
import { revealTreeRow } from '../tree/TreeView/tree-row-reveal.js';

class TestCSSStyleSheet {
  replaceSync(text) {
    this.cssText = text;
  }
}

let focused = null;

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
  // linkedom has no focus model: track the focused element so the tree can read document.activeElement.
  Object.defineProperty(window.document, 'activeElement', {
    configurable: true,
    get: () => focused,
  });
  window.HTMLElement.prototype.focus = function focus() {
    focused = this;
  };
  globalThis.getComputedStyle = () => ({
    getPropertyValue: () => '',
  });
}

async function nextRenderTick() {
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function box(left, top, width, height) {
  return () => ({
    left,
    top,
    right: left + width,
    bottom: top + height,
    width,
    height,
  });
}

test('sn-tree-panel documents its horizontal overflow and kind options with ellipsis as the default', async () => {
  let [registry, customElementsText, panelStyles, viewStyles] = await Promise.all([
    readFile(new URL('../manifest/component-registry.js', import.meta.url), 'utf8'),
    readFile(new URL('../custom-elements.json', import.meta.url), 'utf8'),
    readFile(new URL('../tree/TreePanel/TreePanel.css.js', import.meta.url), 'utf8'),
    readFile(new URL('../tree/TreeView/TreeView.css.js', import.meta.url), 'utf8'),
  ]);
  let declaration = JSON.parse(customElementsText).modules
    .flatMap((module) => module.declarations || [])
    .find((item) => item.tagName === 'sn-tree-panel');
  let attributes = declaration.attributes.map((attribute) => attribute.name);

  assert.ok(attributes.includes('horizontal-overflow'));
  assert.ok(attributes.includes('hide-kind'));
  assert.match(registry, /tagName: 'sn-tree-panel'[\s\S]*?name: 'horizontal-overflow'[\s\S]*?ellipsis \(default\)/);
  assert.match(registry, /tagName: 'sn-tree-panel'[\s\S]*?name: 'hide-kind'/);
  // Without the attributes a panel keeps the truncating label of the tree view.
  assert.match(viewStyles, /\.sn-tree-label \{[\s\S]*?text-overflow: ellipsis;[\s\S]*?white-space: nowrap;/);
  assert.match(panelStyles, /sn-tree-panel\[horizontal-overflow='scroll'\] \{[\s\S]*?inline-size: max-content;[\s\S]*?min-inline-size: 100%;/);
  assert.match(panelStyles, /sn-tree-panel\[hide-kind\] \.sn-tree-kind \{/);
});

test('revealTreeRow scrolls only its tree container to show the icon and label of a row', () => {
  let scroller = {
    clientTop: 0,
    clientLeft: 0,
    clientWidth: 100,
    clientHeight: 200,
    scrollTop: 0,
    scrollLeft: 0,
    getBoundingClientRect: box(0, 0, 100, 200),
    parentElement: null,
  };
  let label = { getBoundingClientRect: box(150, 0, 60, 20) };
  let icon = { getBoundingClientRect: box(130, 0, 16, 20) };
  let row = {
    parentElement: scroller,
    getBoundingClientRect: box(0, 230, 260, 20),
    querySelector: (selector) => (selector === '.sn-tree-label' ? label : icon),
  };
  globalThis.getComputedStyle = (element) => (element === scroller
    ? { overflowX: 'auto', overflowY: 'auto' }
    : { overflowX: 'visible', overflowY: 'visible' });

  revealTreeRow(row);
  assert.equal(scroller.scrollTop, 50);
  // The label end (210) passes the right edge (100); the shift stops at the icon start (130).
  assert.equal(scroller.scrollLeft, 110);

  label.getBoundingClientRect = box(-80, 0, 40, 20);
  icon.getBoundingClientRect = box(-100, 0, 16, 20);
  row.getBoundingClientRect = box(-110, 50, 260, 20);
  revealTreeRow(row);
  assert.equal(scroller.scrollTop, 50);
  assert.equal(scroller.scrollLeft, 10);

  // A label box stretched across the scrolled tree: only its text counts, so a short visible name does not move it.
  label.getBoundingClientRect = box(30, 0, 400, 20);
  label.ownerDocument = {
    createRange: () => ({
      selectNodeContents() {},
      getBoundingClientRect: box(30, 0, 50, 20),
    }),
  };
  icon.getBoundingClientRect = box(10, 0, 16, 20);
  row.getBoundingClientRect = box(0, 50, 430, 20);
  revealTreeRow(row);
  assert.equal(scroller.scrollLeft, 10);
});

test('a tree refresh keeps keyboard focus on the row with the same id', async () => {
  installDom();
  await import('../tree/TreeView/TreeView.js');

  let tree = document.createElement('sn-tree-view');
  document.body.append(tree);
  await nextRenderTick();
  let items = [
    {
      id: 'src',
      label: 'src',
      kind: 'directory',
      children: [
        {
          id: 'src/index.js',
          label: 'index.js',
          kind: 'file',
        },
      ],
    },
    {
      id: 'README.md',
      label: 'README.md',
      kind: 'file',
    },
  ];
  tree.items = items;
  tree.querySelector('.sn-tree-row[data-tree-id="README.md"]').focus();

  tree.items = items.map((item) => ({ ...item }));
  let row = tree.querySelector('.sn-tree-row[data-tree-id="README.md"]');
  assert.equal(document.activeElement, row);
  assert.equal(row.querySelector('.sn-tree-kind').textContent, 'file');
  tree.remove();
});

test('Shift + wheel scrolls a sideways-scrolling tree panel and leaves the default panel alone', async () => {
  installDom();
  await import('../tree/TreePanel/TreePanel.js');

  let wheel = (panel) => {
    let content = panel.querySelector('.sn-tree-panel-content');
    Object.defineProperty(content, 'scrollWidth', { configurable: true, value: 400 });
    Object.defineProperty(content, 'clientWidth', { configurable: true, value: 100 });
    content.scrollLeft = 0;
    // linkedom does not dispatch onwheel properties, so call the bound handler with a wheel-shaped event.
    let event = {
      shiftKey: true,
      deltaX: 0,
      deltaY: 120,
      deltaMode: 0,
      currentTarget: content,
      defaultPrevented: false,
      preventDefault() {
        this.defaultPrevented = true;
      },
    };
    assert.equal(content.onwheel, panel.$.onContentWheel);
    panel.$.onContentWheel(event);
    return [content.scrollLeft, event.defaultPrevented];
  };

  let scrolling = document.createElement('sn-tree-panel');
  scrolling.setAttribute('horizontal-overflow', 'scroll');
  document.body.append(scrolling);
  await nextRenderTick();
  assert.deepEqual(wheel(scrolling), [120, true]);

  let truncating = document.createElement('sn-tree-panel');
  document.body.append(truncating);
  await nextRenderTick();
  assert.deepEqual(wheel(truncating), [0, false]);
  scrolling.remove();
  truncating.remove();
});
