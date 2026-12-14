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

let { window } = parseHTML('<!doctype html><html><head></head><body></body></html>');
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
  requestAnimationFrame: (callback) => setTimeout(callback, 0),
  cancelAnimationFrame: (id) => clearTimeout(id),
});
window.document.adoptedStyleSheets = [];

await import('../node/GraphNode/GraphNode.js');

const REJECTED = [
  'javascript:alert(1)',
  ' JavaScript:alert(1)',
  'java\tscript:alert(1)',
  'data:text/html;base64,PHNjcmlwdD4=',
  'vbscript:msgbox(1)',
];

function tick() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

async function mountGraphNode(params) {
  let el = document.createElement('graph-node');
  el._nodeData = {
    id: 'node-1',
    label: 'Linked node',
    category: 'default',
    params,
    inputs: {},
    outputs: {},
    controls: {},
  };
  document.body.append(el);
  await tick();
  return el;
}

test('graph node links never carry a script or data scheme', async () => {
  for (let url of REJECTED) {
    let el = await mountGraphNode({
      summary: 'Summary',
      href: url,
      items: [
        {
          title: 'Item',
          href: url,
        },
      ],
    });
    let contentLink = el.querySelector('.sn-node-link');
    let itemLink = el.querySelector('.sn-node-item');
    assert.equal(contentLink.hasAttribute('href'), false, `content link ${url}`);
    assert.equal(contentLink.hasAttribute('hidden'), true, `content link hidden ${url}`);
    assert.equal(itemLink.hasAttribute('href'), false, `item link ${url}`);
    el.remove();
  }
});

test('graph node links keep http, https, mailto and relative targets', async () => {
  let el = await mountGraphNode({
    summary: 'Summary',
    href: 'https://example.test/page',
    items: [
      {
        title: 'Docs',
        href: '/docs/guide',
      },
      {
        title: 'Site',
        href: 'https://example.test/site',
        external: true,
      },
    ],
  });
  let contentLink = el.querySelector('.sn-node-link');
  assert.equal(contentLink.getAttribute('href'), 'https://example.test/page');
  assert.equal(contentLink.getAttribute('rel'), 'noopener noreferrer');
  let items = el.querySelectorAll('.sn-node-item');
  assert.equal(items[0].getAttribute('href'), '/docs/guide');
  assert.equal(items[1].getAttribute('href'), 'https://example.test/site');
  assert.equal(items[1].getAttribute('rel'), 'noopener noreferrer');

  el.$.href = 'mailto:team@example.test';
  await tick();
  assert.equal(contentLink.getAttribute('href'), 'mailto:team@example.test');
  el.$.href = 'javascript:alert(1)';
  await tick();
  assert.equal(contentLink.hasAttribute('href'), false, 'a later href is checked too');
});
