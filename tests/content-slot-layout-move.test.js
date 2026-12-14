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

await import('../display/CodeBlock/CodeBlock.js');

async function renderTick() {
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

async function mountMarkdown(raw) {
  document.body.innerHTML = '';
  let codeBlock = document.createElement('code-block');
  document.body.append(codeBlock);
  await renderTick();
  codeBlock.setContent(raw, 'md');
  await renderTick();
  return codeBlock;
}

/**
 * Moves a node the way a layout move does: out of the document and back in the same task.
 * @param {Element} node
 */
function moveWithinLayout(node) {
  let parent = node.parentElement;
  node.remove();
  parent.append(node);
}

test('code block keeps composing content slots after a layout move', async () => {
  let codeBlock = await mountMarkdown('# One\n\n:::content-slot main');
  let composed = [];
  codeBlock.renderContentSlots((slot, key) => {
    composed.push(key);
    slot.append(document.createElement('div'));
  });
  assert.deepEqual(composed, ['main']);

  moveWithinLayout(codeBlock);
  await renderTick();
  assert.deepEqual(composed, ['main'], 'a move alone does not recompose the slots');

  codeBlock.setContent('# Two\n\n:::content-slot next', 'md');
  await renderTick();
  assert.deepEqual(composed, ['main', 'next'], 'markdown replaced after the move recomposes its slots');
  assert.equal(codeBlock.querySelector('.cb-md .cb-content-slot[data-content-slot="next"]').children.length, 1);
});

test('code block does not compose while it is out of the document', async () => {
  let codeBlock = await mountMarkdown('# One\n\n:::content-slot main');
  let count = 0;
  codeBlock.renderContentSlots(() => {
    count += 1;
  });
  let parent = codeBlock.parentElement;
  codeBlock.remove();
  await renderTick();
  codeBlock.setContent('# Two\n\n:::content-slot main', 'md');
  await renderTick();
  assert.equal(count, 1, 'no composition while detached');

  parent.append(codeBlock);
  await renderTick();
  codeBlock.setContent('# Three\n\n:::content-slot main', 'md');
  await renderTick();
  assert.equal(count, 2, 'composition resumes once it is back in the document');
});
