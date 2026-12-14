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

class TestSpeechRecognition {
  static active = new Set();

  start() {
    TestSpeechRecognition.active.add(this);
  }

  abort() {
    TestSpeechRecognition.active.delete(this);
  }

  stop() {
    TestSpeechRecognition.active.delete(this);
  }
}

window.SpeechRecognition = TestSpeechRecognition;

await import('../chat/ChatComposer/ChatComposer.js');

const DESTRUCTION_WAIT_MS = 150;

let wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Moves a node the way a layout move does: out of the document and back in the same task.
 * @param {Element} node
 * @param {Element} parent
 */
function moveWithinLayout(node, parent) {
  node.remove();
  parent.appendChild(node);
}

test('chat composer keeps wake listening and its voice runtime across a layout move and releases them on destroy', async () => {
  let host = document.createElement('div');
  document.body.appendChild(host);
  let composer = document.createElement('chat-composer');
  host.appendChild(composer);
  await settle();

  await composer._handleDefaultWakeListen('start');
  let runtime = composer._voiceRuntime;
  assert.ok(runtime, 'wake listening creates the voice runtime');
  assert.equal(TestSpeechRecognition.active.size, 1, 'wake recognition runs');

  moveWithinLayout(composer, host);
  await wait(DESTRUCTION_WAIT_MS);
  assert.equal(composer._localVoiceActiveMode, 'wake', 'still in wake mode after a layout move');
  assert.equal(TestSpeechRecognition.active.size, 1, 'wake recognition still runs after a layout move');
  assert.equal(composer._voiceRuntime, runtime, 'the same voice runtime after a layout move');

  composer.remove();
  await wait(DESTRUCTION_WAIT_MS);
  assert.equal(TestSpeechRecognition.active.size, 0, 'wake recognition stops on destroy');
  assert.equal(composer._voiceRuntime, null, 'voice runtime released on destroy');
  teardownDom();
});
