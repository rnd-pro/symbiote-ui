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

await import('../chat/ChatComposer/ChatComposer.js');

test('chat composer names the send and stop button from the host and marks it busy while sending', async () => {
  let composer = document.createElement('chat-composer');
  document.body.appendChild(composer);
  await settle();
  let button = composer.querySelector('.btn-send');

  assert.equal(button.hasAttribute('aria-label'), false, 'no library text without the host labels');
  assert.equal(button.getAttribute('aria-busy'), 'false');

  composer.setSendLabels({ send: 'Host send', stop: 'Host stop' });
  await settle();
  assert.equal(button.getAttribute('aria-label'), 'Host send');
  assert.equal(button.getAttribute('title'), 'Host send');

  composer.setSending(true);
  await settle();
  assert.equal(button.getAttribute('aria-label'), 'Host stop');
  assert.equal(button.getAttribute('aria-busy'), 'true');
  assert.ok(button.classList.contains('btn-stop'));

  composer.setSending(false);
  await settle();
  assert.equal(button.getAttribute('aria-label'), 'Host send');
  assert.equal(button.getAttribute('aria-busy'), 'false');
  assert.equal(composer.querySelector('[ref="sendIcon"], .btn-send .material-symbols-outlined').getAttribute('aria-hidden'), 'true');

  composer.remove();
  teardownDom();
});
