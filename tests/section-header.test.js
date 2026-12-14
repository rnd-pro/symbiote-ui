import { acquireCurrentTestFileLock } from './test-lock.js';
await acquireCurrentTestFileLock(import.meta.url);

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parseHTML } from 'linkedom';

import { HEADER_LEVEL_TOKENS } from '../themes/header-levels.js';

class TestCSSStyleSheet {
  replaceSync(text) {
    this.cssText = text;
  }
}

function installSsrDom() {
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
    getPropertyValue() {
      return '';
    },
  });
}

let wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function nextRenderTick() {
  await Promise.resolve();
  await wait(0);
}

installSsrDom();
await import('../layout/SectionHeader/SectionHeader.js');

/**
 * @param {string} markup
 */
async function mount(markup) {
  let host = document.createElement('div');
  host.innerHTML = markup;
  document.body.append(host);
  await nextRenderTick();
  return host.firstElementChild;
}

test('sn-section-header renders host text as a heading with a tooltip and keeps host meta and actions', async () => {
  let el = await mount(`<sn-section-header level="pane" heading="Card title" description="Running" icon="view_kanban">
    <span class="meta">2 runs</span>
    <button slot="actions" class="action">Refresh</button>
  </sn-section-header>`);
  let title = el.querySelector('.sn-section-title');

  assert.equal(title.textContent, 'Card title');
  assert.equal(title.getAttribute('role'), 'heading');
  assert.equal(title.getAttribute('aria-level'), '2');
  assert.equal(title.title, 'Card title');
  assert.equal(el.querySelector('.sn-section-description').textContent, 'Running');
  assert.equal(el.querySelector('.sn-section-icon').textContent, 'view_kanban');
  assert.ok(el.querySelector('.sn-section-heading > .meta'), 'default slot content follows the title');
  assert.ok(el.querySelector('.sn-section-actions > .action'), 'actions slot content sits at the end');
  assert.equal(el.querySelector('.action').hasAttribute('slot'), false);

  el.remove();
});

test('sn-section-header follows attribute changes and hides empty parts', async () => {
  let el = await mount('<sn-section-header heading="Staged"></sn-section-header>');
  let title = el.querySelector('.sn-section-title');

  assert.equal(title.getAttribute('aria-level'), '3');
  assert.equal(el.querySelector('.sn-section-icon').hasAttribute('hidden'), true);
  assert.equal(el.querySelector('.sn-section-description').hasAttribute('hidden'), true);

  el.setAttribute('heading', 'Unstaged');
  el.setAttribute('level', 'pane');
  await nextRenderTick();
  assert.equal(title.textContent, 'Unstaged');
  assert.equal(title.getAttribute('aria-level'), '2');

  el.removeAttribute('heading');
  await nextRenderTick();
  assert.equal(title.textContent, '');
  assert.equal(title.title, '');
  assert.equal(title.hasAttribute('hidden'), true);

  el.remove();
});

test('sn-section-header styles read header level tokens only, without literal geometry or text', () => {
  let css = readFileSync(new URL('../layout/SectionHeader/SectionHeader.css.js', import.meta.url), 'utf8');
  let tpl = readFileSync(new URL('../layout/SectionHeader/SectionHeader.tpl.js', import.meta.url), 'utf8');
  let used = [...css.matchAll(/var\((--sn-header-[a-z-]+)\)/g)].map((match) => match[1]);

  assert.ok(used.length > 10);
  for (let name of used) {
    assert.ok(name in HEADER_LEVEL_TOKENS, `${name} is not a header level token`);
  }
  assert.doesNotMatch(css, /[^0-9]([2-9]|\d{2,})px|font-weight: \d|uppercase/);
  assert.match(css, /&\[level="pane"\] \{[\s\S]*?block-size: var\(--sn-header-pane-min-height\);/);
  assert.equal(tpl.replace(/\$\{\{[^}]*\}\}/g, '').replace(/<[^>]+>/g, '').replace(/html`|`;|import[^;]+;|export default/g, '').trim(), '');
});
