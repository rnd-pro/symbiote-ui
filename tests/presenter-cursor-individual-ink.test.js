import { acquireCurrentTestFileLock } from './test-lock.js';
await acquireCurrentTestFileLock(import.meta.url);

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseHTML } from 'linkedom';
import { createPresenterCursor } from '../chat/presenter-cursor.js';

function makeDom() {
  let { window } = parseHTML('<!doctype html><html><body></body></html>');
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 800 });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 600 });
  window.getComputedStyle = (el) => ({
    overflow: el.style?.overflow || 'visible',
    overflowX: el.style?.overflowX || el.style?.overflow || 'visible',
    overflowY: el.style?.overflowY || el.style?.overflow || 'visible',
    clipPath: el.style?.clipPath || 'none',
    contain: el.style?.contain || '',
  });
  window.requestAnimationFrame = () => 0;
  return window;
}

function target(document, rect) {
  let el = document.createElement('section');
  el.getBoundingClientRect = () => ({ ...rect, right: rect.left + rect.width, bottom: rect.top + rect.height });
  document.body.appendChild(el);
  return el;
}

const draw = (cursor, el, annotationId) => cursor.presentAnnotationFrame(
  el,
  { marker: 'oval' },
  { progress: 1, seed: 5, accumulate: true, annotationId },
);

test('with individual ink every committed drawing is its own path with its own id', () => {
  let window = makeDom();
  let cursor = createPresenterCursor(window.document, { individualInk: true });
  let first = target(window.document, { left: 100, top: 100, width: 120, height: 60 });
  let second = target(window.document, { left: 300, top: 220, width: 120, height: 60 });
  draw(cursor, first, 'step:oval:battery');
  draw(cursor, second, 'step:oval:lamp');

  let marks = [...window.document.querySelectorAll('.pc-ink-mark')];
  assert.deepEqual(marks.map((mark) => mark.getAttribute('data-mark-id')), ['step:oval:battery', 'step:oval:lamp']);
  assert.ok(marks.every((mark) => /^M/.test(mark.getAttribute('d'))));
  assert.notEqual(marks[0].getAttribute('d'), marks[1].getAttribute('d'));
  // The layer's own first path carries only the drawing in progress.
  assert.equal(window.document.querySelector('.pc-ink > path:not(.pc-ink-mark)').getAttribute('d'), '');
});

test('drawing the same id again replaces that drawing, it does not add one', () => {
  let window = makeDom();
  let cursor = createPresenterCursor(window.document, { individualInk: true });
  let el = target(window.document, { left: 100, top: 100, width: 120, height: 60 });
  draw(cursor, el, 'step:oval:battery');
  draw(cursor, el, 'step:oval:battery');
  assert.equal(window.document.querySelectorAll('.pc-ink-mark').length, 1);
});

test('clearing the markers removes every drawing', () => {
  let window = makeDom();
  let cursor = createPresenterCursor(window.document, { individualInk: true });
  draw(cursor, target(window.document, { left: 100, top: 100, width: 120, height: 60 }), 'a');
  draw(cursor, target(window.document, { left: 300, top: 220, width: 120, height: 60 }), 'b');
  cursor.clear();
  assert.equal(window.document.querySelectorAll('.pc-ink-mark').length, 0);
});

test('without the option the ink stays one layer, as before', () => {
  let window = makeDom();
  let cursor = createPresenterCursor(window.document);
  draw(cursor, target(window.document, { left: 100, top: 100, width: 120, height: 60 }), 'a');
  draw(cursor, target(window.document, { left: 300, top: 220, width: 120, height: 60 }), 'b');
  assert.equal(window.document.querySelectorAll('.pc-ink-mark').length, 0);
  assert.ok((window.document.querySelector('.pc-ink path').getAttribute('d').match(/M/g) || []).length >= 2);
});
