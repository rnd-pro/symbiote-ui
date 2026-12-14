import { acquireCurrentTestFileLock } from './test-lock.js';
await acquireCurrentTestFileLock(import.meta.url);

import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  installDom,
  settle,
  teardownDom,
} from './helpers/node-canvas-dom.js';

installDom();

class RecordingMutationObserver {
  static targets = [];

  observe(target) {
    RecordingMutationObserver.targets.push(target);
  }

  disconnect() {}
}

globalThis.MutationObserver = RecordingMutationObserver;

let { Drag } = await import('../interactions/Drag.js');
await import('../node/NodeCallout/NodeCallout.js');

/**
 * Counts the window listeners currently attached, by event type.
 * @returns {{ count: (type: string) => number, restore: () => void }}
 */
function trackWindowListeners() {
  let active = new Map();
  let add = window.addEventListener;
  let remove = window.removeEventListener;
  window.addEventListener = function (type, listener, options) {
    if (!active.has(type)) active.set(type, new Set());
    active.get(type).add(listener);
    return add.call(this, type, listener, options);
  };
  window.removeEventListener = function (type, listener, options) {
    active.get(type)?.delete(listener);
    return remove.call(this, type, listener, options);
  };
  return {
    count: (type) => active.get(type)?.size || 0,
    restore: () => {
      window.addEventListener = add;
      window.removeEventListener = remove;
    },
  };
}

/**
 * @param {string} type
 * @param {Record<string, unknown>} fields
 */
function pointerEvent(type, fields = {}) {
  let event = new Event(type, {
    bubbles: true,
    cancelable: true,
  });
  let values = {
    pointerType: 'mouse',
    button: 0,
    pageX: 0,
    pageY: 0,
    ...fields,
  };
  for (let [key, value] of Object.entries(values)) {
    Object.defineProperty(event, key, {
      value,
    });
  }
  return event;
}

/**
 * Counts animation frame requests made while the callback runs.
 * @param {() => Promise<void>} callback
 * @returns {Promise<number>}
 */
async function countFrames(callback) {
  let request = globalThis.requestAnimationFrame;
  let frames = 0;
  globalThis.requestAnimationFrame = (handler) => {
    frames += 1;
    return request(handler);
  };
  try {
    await callback();
  } finally {
    globalThis.requestAnimationFrame = request;
  }
  return frames;
}

async function frameTicks(count) {
  for (let index = 0; index < count; index += 1) await settle();
}

function createDrag(element, log) {
  let drag = new Drag();
  drag.initialize(element, {
    getPosition: () => ({
      x: 0,
      y: 0,
    }),
    getZoom: () => 1,
  }, {
    onTranslate: (x, y) => log.push(['translate', x, y]),
    onDrop: (event) => log.push(['drop', event.type]),
  });
  return drag;
}

test('Drag attaches window listeners only while a drag runs and ends the drag on pointercancel', () => {
  let listeners = trackWindowListeners();
  try {
    let log = [];
    let elements = [1, 2, 3].map(() => document.body.appendChild(document.createElement('div')));
    let drags = elements.map((element) => createDrag(element, log));
    assert.equal(listeners.count('pointermove'), 0, 'idle drags keep no window listener');
    assert.equal(listeners.count('pointerup'), 0);

    elements[0].dispatchEvent(pointerEvent('pointerdown', {
      pageX: 10,
      pageY: 10,
    }));
    assert.equal(listeners.count('pointermove'), 1, 'one window listener for the active drag');
    window.dispatchEvent(pointerEvent('pointermove', {
      pageX: 30,
      pageY: 15,
    }));
    window.dispatchEvent(pointerEvent('pointercancel'));
    window.dispatchEvent(pointerEvent('pointermove', {
      pageX: 90,
      pageY: 90,
    }));
    assert.deepEqual(log, [
      ['translate', 20, 5],
      ['drop', 'pointercancel'],
    ], 'a cancelled drag ends and ignores later moves');
    assert.equal(listeners.count('pointermove'), 0, 'listeners leave with the drag');
    assert.equal(listeners.count('pointercancel'), 0);

    elements[1].dispatchEvent(pointerEvent('pointerdown'));
    drags.forEach((drag) => drag.destroy());
    assert.equal(listeners.count('pointermove'), 0, 'destroy during a drag removes its listeners');
  } finally {
    listeners.restore();
    teardownDom();
  }
});

test('node-callout tracks its anchor without a document-wide observer and stops its frame loop while hidden', async () => {
  RecordingMutationObserver.targets = [];
  try {
    let anchor = document.body.appendChild(document.createElement('div'));
    anchor.id = 'callout-anchor';
    let callout = document.createElement('node-callout');
    callout.setAttribute('anchor-selector', '#callout-anchor');
    callout.setAttribute('text', 'Anchor');
    document.body.appendChild(callout);
    await settle();
    assert.equal(
      RecordingMutationObserver.targets.includes(document.documentElement),
      false,
      'no observer watches the whole document',
    );

    let shownFrames = await countFrames(() => frameTicks(4));
    assert.ok(shownFrames >= 3, `the shown callout follows its anchor every frame (${shownFrames})`);

    callout.hide();
    await settle();
    let hiddenFrames = await countFrames(() => frameTicks(4));
    assert.equal(hiddenFrames, 0, 'a hidden callout schedules no frames');

    callout.show();
    let reshownFrames = await countFrames(() => frameTicks(4));
    assert.ok(reshownFrames >= 3, `showing resumes tracking (${reshownFrames})`);

    callout.remove();
    await settle();
    let removedFrames = await countFrames(() => frameTicks(4));
    assert.equal(removedFrames, 0, 'a removed callout schedules no frames');
  } finally {
    teardownDom();
  }
});
