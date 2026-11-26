import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseHTML } from 'linkedom';
import { createShowMdRuntime } from '../chat/show-runtime.js';

const makeDom = () => {
  let { window } = parseHTML('<!doctype html><html><body><p id="a">a</p></body></html>');
  Object.defineProperty(window, 'innerWidth', { value: 960 });
  Object.defineProperty(window, 'innerHeight', { value: 720 });
  window.getComputedStyle = () => ({ overflow: 'visible', overflowX: 'visible', overflowY: 'visible', clipPath: 'none', contain: '' });
  window.matchMedia = () => ({ matches: true });
  // The muted voice ends on animation frames: frames come from timers here.
  window.requestAnimationFrame = (fn) => setTimeout(() => fn(performance.now()), 8);
  window.cancelAnimationFrame = (id) => clearTimeout(id);
  return window;
};

const lesson = {
  title: 'T',
  meta: { lang: 'ru-RU' },
  steps: [
    { id: 'one', title: 'One', mode: 'read', speech: 'раз', cues: [] },
    { id: 'two', title: 'Two', mode: 'read', speech: 'два', cues: [] },
  ],
};

test('busy is true for the whole of a step and of the steps it goes on to, with no gap between them', async () => {
  let hadFrame = globalThis.requestAnimationFrame;
  let hadCancel = globalThis.cancelAnimationFrame;
  globalThis.requestAnimationFrame = (fn) => setTimeout(() => fn(performance.now()), 8);
  globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
  let window = makeDom();
  let seen = [];
  let runtime = createShowMdRuntime({
    doc: window.document,
    lesson,
    onStateChange: (state) => seen.push(state.busy),
  });
  runtime.setMuted(true);
  assert.equal(runtime.getState().busy, false);
  let playing = runtime.playStep(0, { autoAdvance: true });
  assert.equal(runtime.getState().busy, true, 'busy as soon as the step starts');
  await playing;
  assert.equal(runtime.getState().busy, false, 'not busy once the last step has played out');
  let falseBetween = seen.slice(seen.indexOf(true), seen.lastIndexOf(true) + 1).includes(false);
  assert.equal(falseBetween, false, 'busy never dropped between the first step and the next');
  runtime.dispose?.();
  globalThis.requestAnimationFrame = hadFrame;
  globalThis.cancelAnimationFrame = hadCancel;
});
