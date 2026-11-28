import { acquireCurrentTestFileLock } from './test-lock.js';
await acquireCurrentTestFileLock(import.meta.url);

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseHTML } from 'linkedom';
import {
  AgentShowConversation,
  createScriptedAgentProvider,
} from '../chat/agent-show.js';
import { SHOW_RUNTIME_CONTRACT } from '../manifest/show-runtime-catalog.js';
import { DEFAULT_PROVIDER_THEME } from '../themes/default-provider.js';
import { createPanel, createSplit, findPanelByType } from '../layout/LayoutTree.js';
import { CHAT_SHOW_PLAYER_CONTRACT } from '../chat/show-player-contract.js';
import { getComponent } from '../manifest/component-registry.js';
import { createTranslator } from '../locale/index.js';

class TestCSSStyleSheet {
  replaceSync(text) {
    this.cssText = text;
  }
}

let testWindow = null;
let resizeObservers = [];

class TestResizeObserver {
  constructor(callback) {
    this.callback = callback;
    this.targets = new Set();
    this.observeCalls = 0;
    this.disconnectCalls = 0;
    resizeObservers.push(this);
  }

  observe(target) {
    this.observeCalls += 1;
    this.targets.add(target);
  }

  disconnect() {
    this.disconnectCalls += 1;
    this.targets.clear();
  }
}

function installDom() {
  if (testWindow) {
    testWindow.document.body.innerHTML = '';
    testWindow.document.adoptedStyleSheets = [];
    resizeObservers = [];
    return testWindow;
  }
  let { window } = parseHTML('<!doctype html><html><body></body></html>');
  testWindow = window;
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
    ResizeObserver: TestResizeObserver,
    CSSStyleSheet: TestCSSStyleSheet,
    requestAnimationFrame: (callback) => setTimeout(() => callback(Date.now()), 0),
    cancelAnimationFrame: clearTimeout,
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
  });
  if (window.HTMLTextAreaElement && !window.HTMLTextAreaElement.prototype.setSelectionRange) {
    window.HTMLTextAreaElement.prototype.setSelectionRange = () => {};
  }
  window.document.adoptedStyleSheets = [];
  return window;
}

function settle() {
  return new Promise((resolve) => setTimeout(resolve, 20));
}

test('scripted provider keeps one respond boundary and conversation preserves usable contextual history', async () => {
  assert.equal(SHOW_RUNTIME_CONTRACT.chatComposition.specifier, 'symbiote-ui/chat/show-chat');
  assert.equal(SHOW_RUNTIME_CONTRACT.chatComposition.providerMethod, 'respond');
  assert.equal(SHOW_RUNTIME_CONTRACT.chatComposition.actionGatesPlayback, false);
  let provider = createScriptedAgentProvider({
    routes: [
      {
        when: { type: 'message', input: 'start' },
        response: { messages: [
          { role: 'agent', parts: [{ type: 'actions', id: 'first', actions: [{ id: 'details-1', label: 'Details' }] }] },
          { role: 'agent', parts: [{ type: 'embed', key: 'short' }] },
        ] },
      },
      {
        when: { type: 'action', actionId: 'details-1' },
        response: { message: {
          role: 'agent',
          parts: [{ type: 'actions', id: 'second', actions: [{ id: 'details-2', label: 'More' }] }],
        } },
      },
    ],
  });
  assert.deepEqual(Object.keys(provider), ['respond']);

  let conversation = new AgentShowConversation({ provider });
  await conversation.respond({ type: 'message', input: 'start' });
  await conversation.respond({ type: 'action', actionId: 'details-1', payload: { subjectId: 'generic' } });

  assert.deepEqual(conversation.messages.map((message) => message.role), ['user', 'agent', 'agent', 'agent']);
  let items = conversation.messageItems;
  let actionParts = items.flatMap((item) => item.parts.filter((part) => part.type === 'actions'));
  assert.deepEqual(actionParts.map((part) => part.meta.actionState), ['historical', 'current']);
  assert.equal(actionParts[0].actions[0].id, 'details-1', 'historical action remains available');
  assert.equal(actionParts[1].actions[0].id, 'details-2');
});

test('chat-show-player reflects injected timeline/controller state and autoplays without contextual action gating', async () => {
  installDom();
  await import('../chat/show-chat.js');

  let calls = [];
  let videoCalls = [];
  let controller = {
    index: 0,
    isPlaying: false,
    play() { calls.push('play'); this.isPlaying = true; this.onStateChange?.('playing'); },
    toggle() { calls.push('toggle'); },
    prev() { calls.push('prev'); },
    next() { calls.push('next'); },
    stop() { calls.push('stop'); },
    preview(index) { calls.push(`preview:${index}`); },
    seek(index, positionMs) { calls.push(`seek:${index}:${positionMs}`); },
  };
  let player = document.createElement('chat-show-player');
  player.bind({
    controller,
    title: 'Reusable show',
    autoplay: true,
    timeline: {
      turns: [
        { id: 'one', persona: 'guide', text: 'First recognized caption', durationMs: 1_000 },
        { id: 'two', persona: 'agent', text: 'Second recognized caption', durationMs: 2_000 },
        { id: 'three', persona: 'guide', text: 'Third recognized caption', durationMs: 1_000 },
      ],
    },
    videoController: {
      openDetail(detail) { videoCalls.push({ action: 'openDetail', detail }); },
      preview(detail) { videoCalls.push({ action: 'preview', detail }); },
    },
    videoControls: [
      { id: 'detail', label: 'Open video', action: 'openDetail', semantics: 'detail' },
      { id: 'short-preview', label: 'Preview only', action: 'preview', semantics: 'pointer-only' },
    ],
  });
  document.body.append(player);
  await settle();

  assert.equal(player.querySelector('.chat-show-title').textContent, 'Reusable show');
  assert.equal(player.querySelector('.chat-show-icon').textContent, 'auto_stories');
  assert.equal(player.querySelectorAll('.chat-show-row').length, 1, 'compact timeline renders only the current row');
  assert.equal(player.querySelector('[data-header-action="settings"]').textContent, 'more_vert');
  assert.equal(player.querySelector('[data-header-action="close"]').textContent, 'close');
  assert.equal(player.querySelector('[data-control="restart"]').textContent, 'first_page');
  assert.equal(player.querySelector('[data-control="prev"]').textContent, 'skip_previous');
  let headerRequests = [];
  let layoutRequests = [];
  player.addEventListener('chat-show-settings-request', () => headerRequests.push('settings'));
  player.addEventListener('chat-show-close-request', () => headerRequests.push('close'));
  player.addEventListener('chat-show-layout-request', (event) => layoutRequests.push(event.detail.placement));
  player.querySelector('[data-header-action="settings"]').click();
  assert.equal(player.querySelector('.chat-show-menu').hasAttribute('hidden'), false);
  assert.equal(player.querySelector('[data-show-menu-action="layout"]').getAttribute('aria-label'), 'Open Show layout');
  player.querySelector('[data-show-menu-action="layout"]').click();
  player.querySelector('[data-header-action="close"]').click();
  assert.deepEqual(headerRequests, ['settings', 'close']);
  assert.deepEqual(layoutRequests, ['panel']);
  assert.equal(player.querySelector('.chat-show-caption-text').textContent, 'First recognized caption');
  assert.deepEqual(calls, ['play'], 'autoplay starts as soon as the embedded player is connected');

  controller.index = 1;
  controller.onIndexChange?.(1);
  assert.equal(player.querySelector('.chat-show-row[current]')?.dataset.index, '1');
  assert.equal(player.querySelector('.chat-show-caption-text').textContent, 'Second recognized caption');
  assert.equal(player.querySelector('.chat-show-caption-speaker'), null, 'caption uses one full-width text surface');
  assert.equal(player.querySelector('.chat-show-header .chat-show-position'), null, 'scene position is absent from header chrome');
  assert.equal(player.querySelector('.chat-show-progress-time .chat-show-position').textContent, '2 / 3');

  let followedWords = [];
  window.HTMLElement.prototype.scrollIntoView = function scrollIntoView(options) {
    followedWords.push({ text: this.textContent, options });
  };
  player.setState({
    index: 1,
    progress: { positionMs: 1_000 },
    caption: {
      speaker: 'agent',
      text: 'Second recognized caption',
      words: [{ text: 'Second' }, { text: 'recognized' }, { text: 'caption' }],
      activeWordIndex: 1,
    },
    tts: { label: 'Speech', text: 'Aligned speech block', status: 'playing' },
  });
  await settle();
  assert.equal(player.querySelectorAll('.chat-show-caption-word').length, 3);
  assert.equal(player.querySelector('.chat-show-caption-word[active]').textContent, 'recognized');
  let progress = player.querySelector('.chat-show-progress');
  let progressSegments = [...player.querySelectorAll('.chat-show-progress-segment')];
  let progressTrack = player.querySelector('.chat-show-progress-track');
  assert.equal(progressTrack.getAttribute('role'), 'slider');
  assert.equal(progressTrack.getAttribute('aria-valuemin'), '0');
  assert.equal(progressTrack.getAttribute('aria-valuemax'), '4');
  assert.equal(progressTrack.getAttribute('aria-valuenow'), '2');
  assert.equal(progressTrack.getAttribute('aria-valuetext'), '2 / 3 · 0:02 / 0:04');
  assert.equal(player.querySelector('.chat-show-progress-clock').textContent.replace(/\s+/gu, ''), '0:02/0:04');
  assert.equal(progressTrack.style.getPropertyValue('--chat-show-progress-position'), '0.5');
  assert.ok(player.querySelector('.chat-show-progress-thumb'));
  assert.equal(progressSegments.length, 3);
  assert.deepEqual(progressSegments.map((segment) => ({
    weight: segment.style.getPropertyValue('--chat-show-progress-weight'),
    fill: segment.style.getPropertyValue('--chat-show-progress-fill'),
  })), [
    { weight: '1000', fill: '1' },
    { weight: '2000', fill: '0.5' },
    { weight: '1000', fill: '0' },
  ]);
  assert.equal(player.querySelector('.chat-show-caption-viewport').getAttribute('tabindex'), '0');
  assert.equal(player.querySelector('.chat-show-tts'), null, 'the duplicate TTS text surface is not rendered');
  assert.deepEqual(followedWords, [{
    text: 'recognized',
    options: { block: 'nearest', inline: 'nearest', behavior: 'smooth' },
  }]);
  delete window.HTMLElement.prototype.scrollIntoView;

  let playerStyles = (await import('../chat/ChatShowPlayer/ChatShowPlayer.css.js')).default;
  assert.match(playerStyles, /block-size:\s*calc\(3lh \+ var\(--sn-space-xs\)\)/);
  assert.match(playerStyles, /font-size:\s*var\(--sn-chat-show-font-size, var\(--sn-frame-font-size\)\)/);
  assert.match(playerStyles, /--sn-chat-show-header-control-size, var\(--sn-button-icon-size\)/);
  assert.match(playerStyles, /\.chat-show-title\s*\{[^}]*flex:\s*1 1 auto/);
  assert.match(playerStyles, /\.chat-show-caption\s*\{[^}]*display:\s*block/);
  assert.match(playerStyles, /\.chat-show-progress-time\s*\{[^}]*justify-content:\s*space-between/);
  assert.match(playerStyles, /\.chat-show-controls\s*\{[\s\S]*button\s*\{[^}]*font-variation-settings:\s*'FILL' 1/);
  assert.equal((playerStyles.match(/grid-template-columns:\s*max-content minmax\(0, 1fr\)/g) || []).length, 1);
  assert.match(playerStyles, /chat-show-caption-word-item\s*\{[\s\S]*display:\s*inline-block/);
  assert.match(playerStyles, /chat-show-caption-word-item\s*\{[\s\S]*margin-inline-end:\s*var\(--sn-chat-show-caption-word-gap/);
  assert.match(playerStyles, /block-size:\s*var\(--sn-step-2\)/);
  assert.match(playerStyles, /gap:\s*var\(--sn-step-1\)/);
  assert.match(playerStyles, /background:\s*var\(--sn-node-selected,\s*var\(--sn-sys-accent\)\)/);

  let showStyles = (await import('../chat/AgentShowChat/AgentShowChat.css.js')).default;
  assert.match(showStyles, /\.agent-show-player-region[\s\S]*overflow-y:\s*auto/);
  assert.match(showStyles, /> chat-show-player[\s\S]*max-block-size:\s*100%/);

  let videoReceipts = [];
  player.addEventListener('chat-show-video-control', (event) => videoReceipts.push(event.detail));
  player.querySelector('[data-video-control="detail"]').click();
  player.querySelector('[data-video-control="short-preview"]').click();
  assert.deepEqual(videoCalls.map(({ action }) => action), ['openDetail']);
  assert.equal(videoReceipts[0].activated, true);
  assert.equal(videoReceipts[1].activated, false);
  assert.equal(videoReceipts[1].reason, 'pointer-only');

  let controlReceipts = [];
  player.addEventListener('chat-show-control', (event) => controlReceipts.push(event.detail));
  player.querySelector('[data-control="restart"]').click();
  player.querySelector('[data-control="next"]').click();
  player.querySelector('.chat-show-row[data-index="1"]').click();
  assert.deepEqual(calls, ['play', 'seek:0:0', 'next', 'preview:1']);
  assert.deepEqual(controlReceipts[0], { action: 'restart', index: 0, positionMs: 0 });

  let keyEvent = new window.Event('keydown', { bubbles: true, cancelable: true });
  Object.defineProperty(keyEvent, 'key', { value: 'End' });
  progressTrack.dispatchEvent(keyEvent);
  assert.equal(calls.at(-1), 'seek:2:1000', 'keyboard seeking maps overall time to a segment and offset');
});

test('Show player, chat, and dock publish the native panel and segmented seek contract', async () => {
  assert.equal(CHAT_SHOW_PLAYER_CONTRACT.version, 'chat-show-player-v2');
  assert.equal(CHAT_SHOW_PLAYER_CONTRACT.placement, 'inline-or-native-layout-panel');
  assert.deepEqual(CHAT_SHOW_PLAYER_CONTRACT.placementModes, ['inline', 'panel']);

  let player = getComponent('chat-show-player');
  let chat = getComponent('agent-show-chat');
  let shell = getComponent('agent-dock-shell');
  let playerTool = player.contract.webmcp.tools
    .find((tool) => tool.name === 'chat_show_player_control');
  for (let capability of [
    'stable-show-player-region',
    'duration-weighted-segmented-progress',
    'overall-pointer-and-keyboard-seek',
    'presentation-restart',
    'inline-native-panel-reparenting',
  ]) {
    assert.ok(player.contract.capabilities.includes(capability), capability);
  }
  assert.ok(playerTool.inputSchema.properties.action.enum.includes('restart'));
  assert.ok(player.contract.methods.some((method) => method.name === 'setLayoutPlacement'));
  let controlEvent = player.contract.events.find((event) => event.name === 'chat-show-control');
  assert.deepEqual(controlEvent.detail.map(({ name }) => name), [
    'action',
    'index',
    'positionMs',
    'absoluteMs',
    'source',
  ]);
  assert.ok(player.contract.events.some((event) => event.name === 'chat-show-layout-request'));
  assert.match(
    player.contract.properties.find((property) => property.name === 'timeline').description,
    /durationMs/,
  );
  for (let token of [
    '--sn-chat-show-menu-z',
    '--sn-chat-show-menu-min-inline-size',
    '--sn-chat-show-control-size',
    '--sn-chat-show-control-icon-size',
    '--sn-accent-border',
    '--sn-panel-shadow',
    '--sn-radius-full',
    '--sn-transition-normal',
  ]) {
    assert.ok(player.contract.themeAliases.includes(token), token);
  }

  assert.ok(chat.contract.methods.some((method) => method.name === 'getShowPlayer'));
  assert.ok(chat.contract.methods.some((method) => method.name === 'setPlayerHost'));
  assert.ok(chat.contract.capabilities.includes('stable-inline-player-region'));
  assert.equal(chat.contract.capabilities.includes('fixed-live-player-region'), false);
  assert.ok(shell.contract.methods.some((method) => method.name === 'resetPanelLayout'));
  assert.ok(shell.contract.events.some((event) => event.name === 'agent-dock-layout-reset'));
  assert.ok(shell.contract.events.some((event) => event.name === 'agent-show-layout-change'));
  assert.ok(shell.contract.capabilities.includes('native-bottom-show-panel'));
  assert.ok(shell.contract.capabilities.includes('responsive-show-inline-fallback'));
  assert.equal(new Set(shell.contract.capabilities).size, shell.contract.capabilities.length);

  let customElements = JSON.parse(
    await readFile(new URL('../custom-elements.json', import.meta.url), 'utf8'),
  );
  for (let component of [player, chat, shell]) {
    let declaration = customElements.modules
      .flatMap((module) => module.declarations || [])
      .find((item) => item.tagName === component.tagName);
    assert.deepEqual(
      declaration.metadata.contract,
      component.contract,
      `${component.tagName} CEM metadata mirrors the authoritative registry`,
    );
  }

  for (let locale of ['en', 'ru', 'es']) {
    let t = createTranslator({ locale });
    for (let key of [
      'chat.show.menu',
      'chat.show.quickControls',
      'chat.show.openLayout',
      'chat.show.returnToChat',
      'chat.show.progress',
      'chat.show.restart',
    ]) {
      assert.notEqual(t(key), key, `${locale}/${key}`);
    }
  }
});

test('mixed system status and action parts stack at narrow chat widths', async () => {
  let messageStyles = (await import('../chat/ChatMessageItem/ChatMessageItem.css.js')).default;
  assert.match(messageStyles, /\.message\.system:has\(\.status-board, \.action-card, \.actions-card\)/);
  assert.match(messageStyles, /flex-direction: column/);
  assert.match(messageStyles, /\.message\.system \.status-card[\s\S]*max-inline-size: none/);
  assert.match(messageStyles, /\.status-board[\s\S]*grid-template-columns:\s*repeat\(auto-fit, minmax\(min\(100%, 14rem\), 1fr\)\)/);
  assert.doesNotMatch(
    messageStyles,
    /\.actions-card\[data-action-state="historical"\]\s*\{[^}]*opacity/,
    'historical actions stay visually active while remaining identifiable by state',
  );
});

test('agent-dock-shell owns one standard split layout, collapse/drawer state, and preserves one chat composition', async () => {
  assert.equal(DEFAULT_PROVIDER_THEME.tokens['--sn-agent-dock-z'], '16000');
  installDom();
  await import('../chat/show-chat.js');

  let shell = document.createElement('agent-dock-shell');
  shell.getBoundingClientRect = () => ({ width: 1440, height: 844 });
  let main = document.createElement('panel-layout');
  main.setAttribute('slot', 'main');
  shell.append(main);
  document.body.append(shell);
  await settle();

  let chat = shell.getChat();
  assert.ok(chat, 'dock panel mounts the shared agent-show-chat composition');
  assert.equal(shell.ref.layout.$.layoutTree.type, 'split');
  assert.equal(shell.ref.layout.$.layoutTree.first.panelType, 'agent-dock-main');
  assert.equal(shell.ref.layout.$.layoutTree.second.panelType, 'agent-chat');
  assert.equal(shell.querySelector('.agent-dock-resizer'), null, 'the shell does not duplicate panel-layout resizing');
  assert.equal(shell.querySelector('.agent-dock-reveal'), null, 'the shell does not duplicate panel-layout reveal controls');
  assert.equal(main.closest('layout-node').$.panelType, 'agent-dock-main');

  shell.setAgentProvider({ respond: async () => ({ messages: [] }) });
  shell.setMessages([{ role: 'agent', parts: [
    { type: 'text', text: 'History stays mounted' },
    { type: 'embed', key: 'dock-show' },
  ] }]);
  shell.setShow('dock-show', {
    timeline: { turns: [{ persona: 'guide', text: 'Stable embedded player' }] },
    controller: { index: 0, isPlaying: false, play() {}, toggle() {}, prev() {}, next() {}, stop() {}, preview() {} },
  });
  await settle();
  assert.equal(shell.getChat(), chat);
  let dockPlayer = shell.querySelector('.agent-show-player-region > chat-show-player');
  assert.ok(dockPlayer);
  assert.equal(dockPlayer.parentElement.nextElementSibling, chat.getWorkspace().getComposer(), 'player is mounted directly above the composer');
  assert.equal(shell.querySelector('[data-embed-key="dock-show"] chat-show-player'), null, 'the live player stays outside transcript scrolling');

  dockPlayer.querySelector('[data-header-action="settings"]').click();
  dockPlayer.querySelector('[data-show-menu-action="layout"]').click();
  await settle();
  assert.equal(shell.ref.layout.$.layoutTree.direction, 'horizontal', 'the root remains the native chat drawer split');
  assert.equal(shell.ref.layout.$.layoutTree.first.direction, 'vertical', 'Show uses the native bottom split inside the primary workspace');
  assert.equal(shell.ref.layout.$.layoutTree.first.ratio, 0.76, 'Show starts at the compact default height');
  assert.equal(shell.ref.layout.$.layoutTree.first.second.panelType, 'agent-show-panel');
  assert.equal(shell.querySelector('[data-agent-show-panel-host] > chat-show-player'), dockPlayer, 'Show panel reparents the same live player');
  assert.equal(dockPlayer.hasAttribute('panel-layout'), true);
  assert.equal(dockPlayer.querySelector('[data-show-menu-action="layout"]').getAttribute('aria-label'), 'Return Show to chat');
  assert.ok(dockPlayer.closest('layout-node')?.querySelector('.panel-header'), 'expanded Show keeps the native panel header');

  let resized = shell.ref.layout.getLayout();
  resized.ratio = 0.44;
  resized.first.ratio = 0.51;
  shell.ref.layout.setLayout(resized);
  await settle();
  let resets = [];
  shell.addEventListener('agent-dock-layout-reset', (event) => resets.push(event.detail));
  assert.equal(shell.resetPanelLayout('appearance-reset'), true);
  await settle();
  assert.equal(shell.ref.layout.$.layoutTree.first.ratio, 0.76, 'reset restores the compact default Show panel height');
  assert.equal(shell.ref.layout.$.layoutTree.ratio, 0.67, 'reset restores the default workspace/chat ratio');
  assert.equal(shell.getChat(), chat, 'layout reset preserves the live chat component');
  assert.equal(shell.querySelector('[data-agent-show-panel-host] > chat-show-player'), dockPlayer, 'layout reset preserves the live player');
  assert.deepEqual(resets, [{ source: 'appearance-reset' }]);

  let showNode = dockPlayer.closest('layout-node');
  let headerClose = showNode?.querySelector('.header-close-btn');
  assert.equal(headerClose?.hidden, false, 'dynamic Show panel opts into the native header close action');
  headerClose.click();
  await settle();
  assert.equal(shell.querySelector('.agent-show-player-region > chat-show-player'), dockPlayer, 'closing the Show panel restores the same player above the composer');
  assert.equal(dockPlayer.hasAttribute('panel-layout'), false);

  let changes = [];
  shell.addEventListener('agent-dock-change', (event) => changes.push(event.detail));
  shell.close('test');
  assert.equal(shell.hasAttribute('closed'), true);
  assert.equal(findPanelByType(shell.ref.layout.$.layoutTree, 'agent-chat').collapsed, true);
  assert.equal(shell.getChat(), chat, 'closing hides instead of recreating chat/embed state');
  shell.open('test');
  assert.equal(shell.getChat(), chat);
  assert.equal(findPanelByType(shell.ref.layout.$.layoutTree, 'agent-chat').collapsed, false);
  assert.equal(shell.querySelector('.agent-show-player-region > chat-show-player'), dockPlayer);
  assert.deepEqual(changes.map(({ open }) => open), [false, true]);

  shell._isDrawerMode = () => true;
  shell.close('mobile-test');
  shell.open('mobile-test');
  assert.equal(shell.ref.layout.$.drawerEndOpen, true, 'mobile reveal uses the standard end drawer');
  shell.close('mobile-test');
  assert.equal(shell.ref.layout.$.drawerEndOpen, false);
  shell.remove();
});

test('agent-dock-shell restores an open Show panel inline when responsive drawer mode activates', async () => {
  installDom();
  await import('../chat/show-chat.js');

  let shell = document.createElement('agent-dock-shell');
  shell.getBoundingClientRect = () => ({ width: 1440, height: 844 });
  document.body.append(shell);
  await settle();

  shell.setMessages([{ role: 'agent', parts: [{ type: 'embed', key: 'responsive-show' }] }]);
  shell.setShow('responsive-show', {
    timeline: { turns: [{ persona: 'guide', text: 'Responsive embedded player' }] },
    controller: { index: 0, isPlaying: false, play() {}, toggle() {}, prev() {}, next() {}, stop() {}, preview() {} },
  });
  await settle();

  let layout = shell.ref.layout;
  let closeCalls = [];
  let closeUiPanel = layout.closeUiPanel.bind(layout);
  layout.closeUiPanel = (panelType) => {
    closeCalls.push(panelType);
    return closeUiPanel(panelType);
  };

  layout.setAttribute('drawer-mode-active', '');
  await settle();
  assert.deepEqual(closeCalls, [], 'entering drawer mode without a Show panel does not request a panel close');
  layout.removeAttribute('drawer-mode-active');
  await settle();

  let player = shell.querySelector('.agent-show-player-region > chat-show-player');
  player.dispatchEvent(new CustomEvent('chat-show-layout-request', {
    bubbles: true,
    composed: true,
    detail: { placement: 'panel' },
  }));
  await settle();
  assert.equal(player.hasAttribute('panel-layout'), true, 'the Show player starts in the desktop native panel');

  let layoutChanges = [];
  shell.addEventListener('agent-show-layout-change', (event) => layoutChanges.push(event.detail));
  layout.setAttribute('drawer-mode-active', '');
  await settle();

  assert.deepEqual(closeCalls, ['agent-show-panel']);
  assert.equal(findPanelByType(layout.$.layoutTree, 'agent-show-panel', { uiInvoked: true }).collapsed, true);
  assert.equal(shell.querySelector('.agent-show-player-region > chat-show-player'), player, 'drawer entry restores the live player inline');
  assert.equal(player.hasAttribute('panel-layout'), false);
  assert.equal(layoutChanges.at(-1)?.placement, 'inline', 'responsive closure uses the existing Show close lifecycle');
  shell.remove();
});

test('agent-dock-shell preserves the native vertical Show split on mobile', async () => {
  installDom();
  await import('../chat/show-chat.js');

  let shell = document.createElement('agent-dock-shell');
  shell.setAttribute('show-panel-mobile', '');
  shell.setAttribute('show-panel-mobile-close-show', '');
  shell.getBoundingClientRect = () => ({ width: 390, height: 844 });
  document.body.append(shell);
  await settle();

  shell.setMessages([{ role: 'agent', parts: [{ type: 'embed', key: 'mobile-show' }] }]);
  shell.setShow('mobile-show', {
    timeline: { turns: [{ persona: 'guide', text: 'Mobile embedded player' }] },
    controller: { index: 0, isPlaying: false, play() {}, toggle() {}, prev() {}, next() {}, stop() {}, preview() {} },
  });
  await settle();

  let layout = shell.ref.layout;
  layout.setAttribute('drawer-mode-active', '');
  await settle();
  // The linkedom projection measures a zero-width viewport and may clear the
  // manual drawer marker before the request; pin the dock contract directly
  // the same way the collapse/drawer test does.
  shell._isDrawerMode = () => true;

  let player = shell.querySelector('.agent-show-player-region > chat-show-player');
  assert.ok(player, 'drawer mode keeps the live player inline before the panel request');
  let layoutChanges = [];
  shell.addEventListener('agent-show-layout-change', (event) => layoutChanges.push(event.detail));
  player.dispatchEvent(new CustomEvent('chat-show-layout-request', {
    bubbles: true,
    composed: true,
    detail: { placement: 'panel' },
  }));
  await settle();

  let panel = findPanelByType(layout.$.layoutTree, 'agent-show-panel', { uiInvoked: true });
  assert.ok(panel && !panel.collapsed, 'drawer mode with show-panel-mobile opens the native Show panel instead of forcing inline');
  assert.equal(shell.querySelector('[data-agent-show-panel-host] > chat-show-player'), player, 'the native mobile panel reparents the same live player');
  assert.equal(player.hasAttribute('panel-layout'), true, 'the player reports the panel placement');
  assert.equal(layoutChanges.at(-1)?.placement, 'panel', 'drawer panel open uses the native panel lifecycle');
  assert.equal(layout.getAttribute('responsive-mode'), 'drawer', 'the root remains a drawer while its primary workspace owns the vertical Show split');
  assert.equal(layout.$.layoutTree.direction, 'horizontal');
  assert.equal(layout.$.layoutTree.first.direction, 'vertical');
  shell.open('test-chat-toggle');
  await settle();
  shell.close('test-chat-toggle');
  await settle();
  let preservedPanel = findPanelByType(layout.$.layoutTree, 'agent-show-panel', { uiInvoked: true });
  assert.ok(preservedPanel && !preservedPanel.collapsed, 'closing chat keeps the native Show panel open');
  assert.equal(shell.querySelector('[data-agent-show-panel-host] > chat-show-player'), player, 'closing chat preserves the live player');
  shell.remove();
});

test('mobile panel rail discovers nested panels in order and keeps the Show player static', async () => {
  installDom();
  await import('../chat/show-chat.js');

  let shell = document.createElement('agent-dock-shell');
  shell.innerHTML = '<panel-layout slot="main" mobile-panel-rail-child></panel-layout>';
  document.body.append(shell);
  await settle();
  let nested = shell.querySelector('panel-layout[mobile-panel-rail-child]');
  nested.registerPanelType('mobile-extra', { title: 'Extra' });
  nested.registerPanelType('mobile-hidden', { title: 'Hidden', behavior: { swipeControl: 'none' } });
  nested.setLayout(createSplit(
    'vertical',
    createPanel('mobile-hidden', {}, { swipeControl: 'none' }),
    createPanel('mobile-extra'),
  ));
  await settle();
  let chat = shell.getChat();

  let target = document.createElement('div');
  document.body.append(target);
  let outer = shell.ref.layout;
  outer.setMobilePanelRail(true, { target, label: 'Workspace panels' });
  await settle();

  let labels = () => Array.from(target.querySelectorAll('.mobile-panel-rail button'), (button) => button.textContent);
  assert.deepEqual(labels(), ['Extra', 'Agent'], 'the rail traverses nested layouts in depth-first panel order');
  let hiddenPanel = findPanelByType(nested.$.layoutTree, 'mobile-hidden');
  let hiddenNode = Array.from(nested.querySelectorAll('layout-node'))
    .find((node) => node.$?.nodeId === hiddenPanel.id);
  assert.equal(hiddenNode.hasAttribute('mobile-panel-rail-excluded'), true,
    'panels opted out of mobile swiping stay out of the rail and its slide hit areas');
  assert.equal(hiddenNode.hasAttribute('mobile-panel-rail-item'), false);
  assert.equal(outer.ref.mobilePanelRail.getAttribute('aria-label'), 'Workspace panels');
  outer.scrollTo = () => {};
  target.querySelector('[data-mobile-panel-id]:last-child').click();
  nested.registerPanelType('mobile-before', { title: 'Before' });
  nested.setLayout(createSplit('horizontal', createPanel('mobile-before'), nested.$.layoutTree));
  await settle();
  assert.deepEqual(labels(), ['Before', 'Extra', 'Agent'], 'new nested panels retain depth-first order');
  assert.equal(
    target.querySelector('[aria-current="page"]')?.textContent,
    'Agent',
    'the selected panel stays selected when its index shifts',
  );

  outer.setMobilePanelRail(false);
  await settle();
  assert.equal(nested.hasAttribute('mobile-panel-rail-child'), true,
    'disabling the rail preserves the declared nested layout boundary');
  outer.setMobilePanelRail(true, { target, label: 'Workspace panels' });
  await settle();
  assert.deepEqual(labels(), ['Before', 'Extra', 'Agent'],
    're-enabling the rail rediscovers nested panels in their current order');
  assert.equal(hiddenNode.hasAttribute('mobile-panel-rail-excluded'), true,
    'a preceding opt-out panel stays excluded after later panels are processed');

  nested.closeUiPanel('mobile-extra');
  await settle();
  assert.deepEqual(labels(), ['Before', 'Extra', 'Agent'], 'closing keeps a registered panel in the navigation sequence');
  assert.equal(target.querySelector('[aria-current="page"]')?.textContent, 'Agent');

  shell.setMessages([{ role: 'agent', parts: [{ type: 'embed', key: 'static-show' }] }]);
  shell.setShow('static-show', {
    timeline: { turns: [{ persona: 'guide', text: 'Static player' }] },
    controller: { index: 0, isPlaying: false, play() {}, toggle() {}, prev() {}, next() {}, stop() {}, preview() {} },
  });
  await settle();
  let host = document.createElement('div');
  document.body.append(host);
  shell.setStaticShowHost(host);
  let player = chat.getShowPlayer();
  player.dispatchEvent(new CustomEvent('chat-show-layout-request', {
    bubbles: true,
    composed: true,
    detail: { placement: 'panel' },
  }));
  await settle();
  assert.equal(host.querySelector('chat-show-player'), player, 'mobile layout keeps the same player in its static host');
  assert.equal(player.hasAttribute('panel-layout'), false, 'static mobile Show does not add another panel to the rail');
  shell.setStaticShowHost(null);
  await settle();
  assert.equal(shell.querySelector('.agent-show-player-region > chat-show-player'), player, 'leaving mobile layout restores that player to the dock');
  shell.remove();
});

test('agent-dock-shell keeps a desktop Show panel visible when entering drawer mode with show-panel-mobile', async () => {
  installDom();
  await import('../chat/show-chat.js');

  let shell = document.createElement('agent-dock-shell');
  shell.setAttribute('show-panel-mobile', '');
  shell.setAttribute('show-panel-mobile-close-show', '');
  shell.getBoundingClientRect = () => ({ width: 1440, height: 844 });
  document.body.append(shell);
  await settle();

  shell.setMessages([{ role: 'agent', parts: [{ type: 'embed', key: 'rotate-show' }] }]);
  shell.setShow('rotate-show', {
    timeline: { turns: [{ persona: 'guide', text: 'Rotating embedded player' }] },
    controller: { index: 0, isPlaying: false, play() {}, toggle() {}, prev() {}, next() {}, stop() {}, preview() {} },
  });
  await settle();

  let layout = shell.ref.layout;
  let player = shell.querySelector('.agent-show-player-region > chat-show-player');
  player.dispatchEvent(new CustomEvent('chat-show-layout-request', {
    bubbles: true,
    composed: true,
    detail: { placement: 'panel' },
  }));
  await settle();
  let desktopPanel = findPanelByType(layout.$.layoutTree, 'agent-show-panel', { uiInvoked: true });
  assert.ok(desktopPanel && !desktopPanel.collapsed, 'the Show panel starts open on desktop');

  layout.setAttribute('drawer-mode-active', '');
  await settle();
  // Pin the dock contract the same way the drawer-open test does: the
  // linkedom projection measures a zero-width viewport and may clear the
  // manual drawer marker.
  shell._isDrawerMode = () => true;
  layout.removeAttribute('drawer-mode-active');
  layout.setAttribute('drawer-mode-active', '');
  await settle();

  let kept = findPanelByType(layout.$.layoutTree, 'agent-show-panel', { uiInvoked: true });
  assert.ok(kept && !kept.collapsed, 'entering drawer mode with show-panel-mobile keeps the Show panel open');
  assert.equal(layout.getAttribute('responsive-mode'), 'drawer', 'the opened Show remains nested in the primary branch while chat stays a drawer');
  assert.equal(layout.$.layoutTree.first.direction, 'vertical');
  assert.equal(layout.$.drawerEndPanelId, shell._dockPanelId, 'the native end drawer continues to target chat');
  assert.equal(shell.querySelector('[data-agent-show-panel-host] > chat-show-player'), player, 'rotation keeps the live player mounted in the Show panel');
  shell.remove();
});

test('agent-dock-shell ends the show when the mobile Show panel is dismissed', async () => {
  installDom();
  await import('../chat/show-chat.js');

  let shell = document.createElement('agent-dock-shell');
  shell.setAttribute('show-panel-mobile', '');
  shell.setAttribute('show-panel-mobile-close-show', '');
  shell.getBoundingClientRect = () => ({ width: 390, height: 844 });
  document.body.append(shell);
  await settle();

  shell.setMessages([{ role: 'agent', parts: [{ type: 'embed', key: 'dismiss-show' }] }]);
  shell.setShow('dismiss-show', {
    timeline: { turns: [{ persona: 'guide', text: 'Dismissed embedded player' }] },
    controller: { index: 0, isPlaying: false, play() {}, toggle() {}, prev() {}, next() {}, stop() {}, preview() {} },
  });
  await settle();

  let layout = shell.ref.layout;
  layout.setAttribute('drawer-mode-active', '');
  await settle();
  shell._isDrawerMode = () => true;

  let player = shell.querySelector('.agent-show-player-region > chat-show-player');
  player.dispatchEvent(new CustomEvent('chat-show-layout-request', {
    bubbles: true,
    composed: true,
    detail: { placement: 'panel' },
  }));
  await settle();
  assert.ok(findPanelByType(layout.$.layoutTree, 'agent-show-panel', { uiInvoked: true }) && !findPanelByType(layout.$.layoutTree, 'agent-show-panel', { uiInvoked: true }).collapsed);

  let closeRequests = [];
  shell.addEventListener('chat-show-close-request', (event) => closeRequests.push(event.target));
  layout.closeUiPanel('agent-show-panel');
  await settle();
  assert.deepEqual(closeRequests, [player], 'dismissing the mobile Show panel requests the player close instead of hiding a running show');
  shell.remove();
});

test('agent-dock-shell keeps the dock closed while the mobile Show panel owns the split', async () => {
  installDom();
  await import('../chat/show-chat.js');

  let shell = document.createElement('agent-dock-shell');
  shell.setAttribute('show-panel-mobile', '');
  shell.setAttribute('show-panel-mobile-close-show', '');
  shell.setAttribute('closed', '');
  shell.getBoundingClientRect = () => ({ width: 390, height: 844 });
  document.body.append(shell);
  await settle();

  shell.setMessages([{ role: 'agent', parts: [{ type: 'embed', key: 'owned-drawer-show' }] }]);
  shell.setShow('owned-drawer-show', {
    timeline: { turns: [{ persona: 'guide', text: 'Owned drawer embedded player' }] },
    controller: { index: 0, isPlaying: false, play() {}, toggle() {}, prev() {}, next() {}, stop() {}, preview() {} },
  });
  await settle();

  let layout = shell.ref.layout;
  layout.setAttribute('drawer-mode-active', '');
  await settle();
  shell._isDrawerMode = () => true;

  let player = shell.querySelector('.agent-show-player-region > chat-show-player');
  player.dispatchEvent(new CustomEvent('chat-show-layout-request', {
    bubbles: true,
    composed: true,
    detail: { placement: 'panel' },
  }));
  await settle();
  assert.equal(layout.getAttribute('responsive-mode'), 'drawer', 'Show keeps the native split inside the primary branch while chat remains a drawer');
  assert.equal(layout.$.layoutTree.first.direction, 'vertical', 'the bottom Show split belongs to the main branch');
  assert.equal(findPanelByType(layout.$.layoutTree, 'agent-chat').collapsed, true, 'the chat stays closed until its drawer is opened');
  assert.equal(shell.hasAttribute('open'), false, 'the dock itself stays closed');

  let changes = [];
  shell.addEventListener('agent-dock-change', (event) => changes.push(event.detail));
  layout.dispatchEvent(new CustomEvent('panel-collapse-toggle', {
    bubbles: true,
    composed: true,
    detail: { panelId: shell._dockPanelId, collapsed: true },
  }));
  await settle();
  assert.deepEqual(changes, [], 'closing an already closed chat leaves the dock state unchanged');
  assert.equal(shell.hasAttribute('open'), false);
  shell._setLayoutOpen(true);
  await settle();
  assert.equal(layout.$.drawerEndPanelId, shell._dockPanelId, 'opening chat targets the native end drawer, not the Show panel');
  shell.remove();
});

test('agent-dock message updates preserve scroll policy through the full composition', async () => {
  installDom();
  await import('../chat/show-chat.js');

  let shell = document.createElement('agent-dock-shell');
  shell.getBoundingClientRect = () => ({ width: 1440, height: 844 });
  document.body.append(shell);
  await settle();

  let transcript = shell.getChat().getWorkspace().getTranscript();
  let scroller = {
    clientHeight: 300,
    querySelectorAll: () => [],
    scrollHeight: 1200,
    scrollTop: 240,
  };
  transcript.getScrollContainer = () => scroller;

  let setMessageItems = transcript.setMessageItems.bind(transcript);
  transcript.setMessageItems = (items) => {
    setMessageItems(items);
    scroller.scrollHeight += 24;
  };

  let scrollCalls = [];
  let scrollToBottom = transcript.scrollToBottom.bind(transcript);
  transcript.scrollToBottom = (options) => {
    scrollCalls.push(options);
    scrollToBottom(options);
  };

  shell.setMessages([{ role: 'agent', text: 'stream frame 1' }]);
  shell.setMessages([{ role: 'agent', text: 'stream frame 2' }]);
  await settle();
  assert.equal(scroller.scrollTop, 240, 'default updates preserve an exact manual position');
  assert.deepEqual(scrollCalls, []);

  scroller.scrollTop = scroller.scrollHeight - scroller.clientHeight;
  shell.setMessages([{ role: 'agent', text: 'stream frame 3' }]);
  await settle();
  assert.equal(scroller.scrollTop, scroller.scrollHeight, 'a pinned transcript follows the new bottom');
  assert.equal(scrollCalls.length, 1, 'the transcript sticky-bottom authority scrolls once');

  scroller.scrollTop = 240;
  scrollCalls = [];
  shell.setMessages(
    [{ role: 'agent', text: 'forced replacement' }],
    { scrollToBottom: true, smooth: true },
  );
  assert.equal(scroller.scrollTop, scroller.scrollHeight, 'an explicit force-bottom request is immediate');
  assert.deepEqual(scrollCalls, [{ smooth: true }], 'the explicit policy reaches the transcript once');

  scroller.scrollTop = 240;
  scrollCalls = [];
  assert.throws(
    () => shell.setMessages(
      [{ role: 'agent', text: 'invalid policy replacement' }],
      { scrollToBottom: 'always' },
    ),
    /chat message update option "scrollToBottom" must be a boolean/,
  );
  shell.setMessages([{ role: 'agent', text: 'replacement after invalid policy' }]);
  await settle();
  assert.equal(scroller.scrollTop, 240, 'a rejected policy cannot leak into a later update');
  assert.deepEqual(scrollCalls, []);

  shell.remove();
  await settle();
  assert.equal(scrollCalls.length, 0, 'teardown cannot trigger a late duplicate scroll');
});

test('agent-dock-shell reparenting keeps a nested panel layout responsive across repeated reconnects', async () => {
  installDom();
  await import('../chat/show-chat.js');

  let width = 1200;
  let main = document.createElement('panel-layout');
  main.setAttribute('slot', 'main');
  main.setAttribute('responsive-mode', 'swipe');
  main.setAttribute('responsive-breakpoint', '760');
  main.getBoundingClientRect = () => ({ width, height: 844, left: 0, top: 0, right: width, bottom: 844 });
  document.body.append(main);
  await settle();

  let mainObserver = resizeObservers.find((observer) => observer.targets.has(main));
  assert.ok(mainObserver, 'the initially connected consumer layout is observed');
  assert.equal(main.hasAttribute('responsive-active'), false);

  let shell = document.createElement('agent-dock-shell');
  shell.getBoundingClientRect = () => ({ width: 390, height: 844, left: 0, top: 0, right: 390, bottom: 844 });
  shell.append(main);
  document.body.append(shell);
  width = 355.6875;
  await settle();

  assert.equal(resizeObservers.filter((observer) => observer === mainObserver).length, 1);
  assert.equal(mainObserver.targets.has(main), true, 'the existing observer resumes after shell reparenting');
  assert.equal(main.hasAttribute('responsive-active'), true);
  assert.equal(main.hasAttribute('drawer-mode-active'), true);
  shell.ref.layout._clearDrawerProjection();
  assert.equal(
    main.querySelector('layout-node[node-type="panel"]').getAttribute('mobile-dock'),
    'primary',
    'an outer layout never clears drawer metadata owned by its nested layout',
  );
  let nestedPanel = main.querySelector('layout-node[node-type="panel"]');
  let stableNodeId = nestedPanel.$.nodeId;
  nestedPanel.$.nodeId = '';
  nestedPanel.removeAttribute('node-type');
  nestedPanel.removeAttribute('mobile-dock');
  main._applyResponsiveLayout();
  assert.equal(nestedPanel.getAttribute('mobile-dock'), 'primary', 'drawer projection uses canonical nodeData while DOM mirrors reconnect');
  nestedPanel.$.nodeId = stableNodeId;
  nestedPanel.setAttribute('node-type', 'panel');
  let observerCountAfterMount = resizeObservers.length;
  let observeCallsAfterMount = mainObserver.observeCalls;
  let disconnectCallsAfterMount = mainObserver.disconnectCalls;

  for (let index = 0; index < 2; index += 1) {
    main.remove();
    shell.querySelector('[data-agent-dock-main-host]').append(main);
    await settle();
  }

  assert.equal(resizeObservers.length, observerCountAfterMount, 'reconnect does not allocate replacement observers');
  assert.equal(mainObserver.targets.has(main), true);
  assert.equal(mainObserver.observeCalls, observeCallsAfterMount + 2, 'each repeated connection observes once');
  assert.equal(mainObserver.disconnectCalls, disconnectCallsAfterMount + 2, 'each repeated disconnect tears down once');
  assert.equal(main.hasAttribute('responsive-active'), true);
  assert.equal(main.hasAttribute('drawer-mode-active'), true);
  let pointerMoveCalls = 0;
  main._onDrawerPointerMove = () => { pointerMoveCalls += 1; };
  main.dispatchEvent(new Event('pointermove'));
  assert.equal(pointerMoveCalls, 1, 'reconnect does not duplicate connection-scoped pointer listeners');
  shell.remove();
});

test('panel layout reconnect restores one window resize fallback when ResizeObserver is unavailable', async () => {
  let testDom = installDom();
  let originalResizeObserver = globalThis.ResizeObserver;
  let originalAddEventListener = testDom.addEventListener.bind(testDom);
  let originalRemoveEventListener = testDom.removeEventListener.bind(testDom);
  let activeResizeListeners = new Set();
  let resizeAdds = 0;
  let resizeRemoves = 0;

  try {
    delete globalThis.ResizeObserver;
    testDom.addEventListener = (type, listener, options) => {
      if (type === 'resize') {
        resizeAdds += 1;
        activeResizeListeners.add(listener);
      }
      return originalAddEventListener(type, listener, options);
    };
    testDom.removeEventListener = (type, listener, options) => {
      if (type === 'resize') {
        resizeRemoves += 1;
        activeResizeListeners.delete(listener);
      }
      return originalRemoveEventListener(type, listener, options);
    };

    let layout = document.createElement('panel-layout');
    document.body.append(layout);
    await settle();
    assert.equal(activeResizeListeners.size, 1);

    for (let index = 0; index < 2; index += 1) {
      layout.remove();
      document.body.append(layout);
      await settle();
      assert.equal(activeResizeListeners.size, 1);
    }

    assert.equal(resizeAdds, 3);
    assert.equal(resizeRemoves, 2);
    layout.remove();
    assert.equal(activeResizeListeners.size, 0);
    assert.equal(resizeRemoves, 3);
  } finally {
    globalThis.ResizeObserver = originalResizeObserver;
    testDom.addEventListener = originalAddEventListener;
    testDom.removeEventListener = originalRemoveEventListener;
  }
});

test('agent-show-chat owns normal submit/history and preserves one stable live player across transcript renders', async () => {
  installDom();
  await import('../chat/show-chat.js');

  let requests = [];
  let provider = {
    async respond(request) {
      requests.push(request);
      if (request.type === 'action') {
        return { message: { role: 'agent', parts: [
          { type: 'text', text: 'Optional detail' },
          { type: 'actions', id: 'follow-up', actions: [{ id: 'again', label: 'Again' }] },
        ] } };
      }
      return { messages: [
        { role: 'agent', parts: [{ type: 'actions', id: 'context', actions: [{ id: 'details', label: 'Details' }] }] },
        { role: 'agent', parts: [{ type: 'embed', key: 'short' }] },
      ] };
    },
  };
  let playCount = 0;
  let showController = {
    index: 0,
    isPlaying: false,
    play() { playCount += 1; this.isPlaying = true; },
    toggle() {}, prev() {}, next() {}, stop() {}, preview() {},
  };

  let chat = document.createElement('agent-show-chat');
  let embedReady = [];
  chat.addEventListener('agent-show-embed-ready', (event) => embedReady.push(event.detail));
  chat.setAgentProvider(provider);
  chat.setShow('short', {
    controller: showController,
    autoplay: true,
    title: 'Short',
    timeline: { turns: [{ persona: 'guide', text: 'Autonomous narration' }] },
  });
  document.body.append(chat);
  await settle();

  let composer = chat.getWorkspace().getComposer();
  assert.equal(composer.$.disabled, false, 'normal composer stays interactive');
  await chat.submit('show me');
  await settle();

  let firstPlayer = chat.querySelector('.agent-show-player-region > chat-show-player');
  assert.ok(firstPlayer, 'show player is mounted in the stable inline player region');
  assert.equal(chat.ref.playerRegion.nextElementSibling, composer, 'the sole live player is pinned above the composer');
  assert.equal(chat.ref.playerRegion.previousElementSibling, chat.getWorkspace().getTranscript(), 'the transcript remains the scrolling region above the player');
  assert.equal(chat.querySelector('[data-embed-key="short"] chat-show-player'), null, 'transcript retains only the embed receipt');
  assert.equal(playCount, 1, 'short narration progresses autonomously');
  assert.equal(requests[0].type, 'message');
  assert.equal(requests[0].input, 'show me');
  assert.equal(embedReady.at(-1)?.playerRegion, chat.ref.playerRegion, 'inline embed receipt reports the connected inline host');
  assert.equal('fixed' in embedReady.at(-1), false, 'embed receipt does not claim fixed placement');

  let externalHost = document.createElement('section');
  document.body.append(externalHost);
  chat.setPlayerHost(externalHost);
  assert.equal(firstPlayer.parentElement, externalHost, 'the same live player is reparented into the external host');

  chat.dispatchEvent(new CustomEvent('chat-workspace-action', {
    bubbles: true,
    detail: { id: 'context', actionId: 'details', payload: { branch: 'detail' } },
  }));
  await settle();

  assert.equal(requests[1].type, 'action', 'contextual action uses the same provider respond boundary');
  assert.equal(showController.isPlaying, true, 'optional detail does not pause or gate narration');
  let actionCards = chat.querySelectorAll('.actions-card');
  assert.equal(actionCards.length, 2, 'older contextual cards accumulate in transcript history');
  assert.equal(actionCards[0].dataset.actionState, 'historical');
  assert.equal(actionCards[0].querySelector('button').disabled, false, 'historical action remains usable');
  assert.equal(actionCards[1].dataset.actionState, 'current');
  assert.equal(externalHost.querySelector('chat-show-player'), firstPlayer, 'the same externally hosted player survives transcript rerender');
  assert.equal(embedReady.at(-1)?.playerRegion, externalHost, 'rerendered embed receipt reports the connected external host');
  assert.equal('fixed' in embedReady.at(-1), false, 'external embed receipt remains placement-neutral');
  chat.remove();
  externalHost.remove();
  await settle();
});
