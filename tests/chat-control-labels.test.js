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
await import('../chat/ChatTranscript/ChatTranscript.js');
await import('../chat/ChatSidebar/ChatSidebar.js');

const COMPOSER_BUTTONS = {
  voiceApprove: '.voice-preview-btn.approve',
  voiceSend: '.voice-preview-btn.send',
  wakeListen: '.btn-wake-listen',
  voiceResponse: '.btn-voice-response',
  voicePresent: '.btn-voice-present',
  voiceCommand: '.btn-voice-command',
  voiceInput: '.btn-mic',
};

test('chat composer icon buttons carry host names only, and a voice control title wins', async () => {
  let composer = document.createElement('chat-composer');
  document.body.appendChild(composer);
  await settle();

  for (let selector of Object.values(COMPOSER_BUTTONS)) {
    let button = composer.querySelector(selector);
    assert.equal(button.hasAttribute('title'), false, `${selector} has no library text`);
  }

  composer.setControlLabels(Object.fromEntries(Object.keys(COMPOSER_BUTTONS).map((key) => [key, `Host ${key}`])));
  await settle();
  for (let [key, selector] of Object.entries(COMPOSER_BUTTONS)) {
    let button = composer.querySelector(selector);
    assert.equal(button.getAttribute('title'), `Host ${key}`);
    assert.equal(button.getAttribute('aria-label'), `Host ${key}`);
  }

  composer.setVoiceControls({ wakeListen: { visible: true, title: 'Listening for the start phrase' } });
  await settle();
  assert.equal(composer.querySelector('.btn-wake-listen').getAttribute('aria-label'), 'Listening for the start phrase');

  composer.setAttachedContext([{ key: 'src/app.js', name: 'app.js', icon: 'description', title: 'src/app.js' }]);
  composer.setControlLabels({ removeContext: 'Host remove' });
  await settle();
  let remove = composer.querySelector('.context-remove');
  assert.equal(remove.getAttribute('aria-label'), 'Host remove');

  composer.remove();
});

test('chat transcript names its scroll-to-bottom button from the host', async () => {
  let transcript = document.createElement('chat-transcript');
  document.body.appendChild(transcript);
  await settle();
  let button = transcript.querySelector('.scroll-bottom-btn');
  assert.equal(button.hasAttribute('title'), false, 'no library text without the host label');

  transcript.setControlLabels({ scrollBottom: 'Host scroll' });
  await settle();
  assert.equal(button.getAttribute('title'), 'Host scroll');
  assert.equal(button.getAttribute('aria-label'), 'Host scroll');
  transcript.remove();
});

test('chat sidebar names its collapse toggle for the action it performs now', async () => {
  let sidebar = document.createElement('chat-sidebar-shell');
  document.body.appendChild(sidebar);
  await settle();
  sidebar.$.collapseNavLabel = 'Host collapse';
  sidebar.$.expandNavLabel = 'Host expand';
  sidebar.setCollapsed(false);
  await settle();
  let toggle = sidebar.querySelector('.chat-nav-header .nav-btn:not(.nav-btn-add)');
  assert.equal(toggle.getAttribute('aria-label'), 'Host collapse');
  sidebar.setCollapsed(true);
  await settle();
  assert.equal(toggle.getAttribute('aria-label'), 'Host expand');
  sidebar.remove();
  teardownDom();
});
