import { acquireCurrentTestFileLock } from './test-lock.js';
await acquireCurrentTestFileLock(import.meta.url);

// Symbiote bindings name state keys; they do not evaluate expressions. Feed items receive their data from
// the feed's itemize list under a plain key and derive the arrow and the visible preview from computed keys.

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
}

async function nextRenderTick() {
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function visiblePreviews(item) {
  return [
    '.sn-event-feed-error',
    'code-block',
    'output-graph-preview',
    'output-list-preview',
    '.sn-event-feed-raw',
  ].filter((selector) => !item.querySelector(selector).hidden);
}

test('event feed items render the events the feed passes through itemize', async () => {
  installDom();
  await import('../display/EventFeed/EventFeed.js');

  let feed = document.createElement('sn-event-feed');
  document.body.append(feed);
  await nextRenderTick();

  feed.setEvents([
    {
      direction: 'call',
      tool: 'get_skeleton',
      args: {
        path: '.',
      },
    },
    {
      direction: 'result',
      tool: 'get_skeleton',
      preview: {
        type: 'raw',
        value: 'skeleton output',
      },
    },
    {
      direction: 'result',
      tool: 'delegate_task',
      success: false,
      preview: {
        error: 'task failed',
      },
    },
  ]);
  await nextRenderTick();

  let [call, result, failure] = feed.querySelectorAll('sn-event-feed-item');
  assert.ok(failure, 'three feed items are rendered');

  assert.equal(call.querySelector('.sn-event-feed-tool').textContent, 'get_skeleton');
  assert.equal(call.querySelector('.sn-event-feed-arrow').textContent, '->');
  assert.equal(call.querySelector('.sn-event-feed-args').textContent, '{"path":"."}');
  assert.equal(call.hasAttribute('data-is-call'), true);

  assert.equal(result.querySelector('.sn-event-feed-arrow').textContent, '<-');
  assert.equal(result.hasAttribute('data-is-call'), false);
  assert.equal(result.hasAttribute('data-success'), true);
  assert.deepEqual(visiblePreviews(result), ['.sn-event-feed-raw']);
  assert.equal(result.querySelector('.sn-event-feed-raw').textContent, 'skeleton output');

  assert.equal(failure.hasAttribute('data-success'), false);
  assert.deepEqual(visiblePreviews(failure), ['.sn-event-feed-error']);
  assert.equal(failure.querySelector('.sn-event-feed-error').textContent, 'task failed');

  feed.setEvents([{ id: 'old', tool: 'read', direction: 'call' }]);
  await nextRenderTick();
  let retained = feed.querySelector('sn-event-feed-item');
  feed.addEvent({ id: 'new', tool: 'sync', direction: 'call' });
  await nextRenderTick();
  assert.equal(feed.querySelectorAll('sn-event-feed-item')[1], retained);
  feed.remove();
});
