import { acquireCurrentTestFileLock } from './test-lock.js';
await acquireCurrentTestFileLock(import.meta.url);

// Since Symbiote 3.9 a nested custom element owns the bindings in its light-DOM children. A template that binds the
// host's state inside such an element (slotted content of sn-button, sn-card, graph-explorer-shell...) must mark that
// element process-inner-html="false", or the bindings are never processed. This scans every component template.

import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseHTML } from 'linkedom';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const SKIPPED_FOLDERS = /^(tests|demo|site|scripts|node_modules|artifacts|skills)\//;

class TestCSSStyleSheet {
  replaceSync(text) {
    this.cssText = text;
  }
}

function installDom() {
  let { window } = parseHTML('<!doctype html><html><body></body></html>');
  let defined = [];
  let define = window.customElements.define.bind(window.customElements);
  window.customElements.define = (name, component, options) => {
    defined.push([name, component]);
    return define(name, component, options);
  };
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
  return defined;
}

function hasBinding(element) {
  return element.hasAttribute('bind')
    || element.hasAttribute('ref')
    || element.hasAttribute('itemize')
    || [...element.childNodes].some((node) => node.nodeType === 3 && /\{\{.+?\}\}/.test(node.textContent))
    || [...element.attributes].some((attribute) => /\{\{.+?\}\}/.test(attribute.value));
}

/**
 * @param {string} template
 */
function strandedBindings(template) {
  let found = [];
  let holder = document.createElement('template');
  holder.innerHTML = template;
  let walk = (fragment) => {
    for (let element of fragment.querySelectorAll('*')) {
      if (!hasBinding(element)) continue;
      for (let parent = element.parentElement; parent; parent = parent.parentElement) {
        if (parent.localName.includes('-') && parent.getAttribute('process-inner-html') !== 'false') {
          found.push(`<${parent.localName}> holds <${element.localName} ${element.getAttribute('bind') ?? element.getAttribute('ref') ?? ''}>`);
          break;
        }
      }
    }
    for (let inner of fragment.querySelectorAll('template')) walk(inner.content);
  };
  walk(holder.content);
  return found;
}

test('component templates leave no host binding inside a nested custom element that owns it', async () => {
  let defined = installDom();
  let files = execFileSync('git', ['ls-files', '*.js'], { cwd: repoRoot, encoding: 'utf8' })
    .split('\n')
    .filter((file) => file && !SKIPPED_FOLDERS.test(file) && file.includes('/'));
  let templates = [];
  for (let file of files) {
    let module;
    try {
      module = await import(new URL(`../${file}`, import.meta.url).href);
    } catch {
      continue;
    }
    for (let [key, value] of Object.entries(module)) {
      if (typeof value === 'string' && /bind=|\{\{/.test(value)) templates.push([`${file}#${key}`, value]);
    }
  }
  for (let [name, component] of defined) {
    if (typeof component.template === 'string') templates.push([name, component.template]);
  }
  assert.ok(defined.some(([name]) => name === 'chat-composer'), 'chat-composer was scanned');
  let findings = templates.flatMap(([where, template]) => strandedBindings(template).map((finding) => `${where}: ${finding}`));
  assert.deepEqual([...new Set(findings)], []);
});
