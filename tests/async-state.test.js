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

function installSsrDom() {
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
  Object.defineProperty(window.HTMLElement.prototype, 'adoptedStyleSheets', {
    configurable: true,
    get() {
      return this.__symbioteSsrSheets || [];
    },
    set(value) {
      this.__symbioteSsrSheets = value;
    },
  });
  globalThis.getComputedStyle = (element) => {
    return {
      getPropertyValue(prop) {
        return element.style?.getPropertyValue?.(prop) || '';
      },
    };
  };
  return window;
}

let wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function nextRenderTick() {
  await Promise.resolve();
  await wait(0);
}

installSsrDom();
await import('../display/AsyncState/AsyncState.js');

/**
 * @param {Record<string, string>} attributes
 */
async function mountRegion(attributes = {}) {
  let el = document.createElement('sn-async-state');
  for (let [name, value] of Object.entries(attributes)) {
    el.setAttribute(name, value);
  }
  let content = document.createElement('div');
  content.className = 'host-content';
  content.textContent = 'host data';
  el.append(content);
  document.body.append(el);
  await nextRenderTick();
  return {
    el,
    content,
    placeholder: el.querySelector('.sn-async-placeholder'),
    progress: el.querySelector('.sn-async-progress'),
    message: el.querySelector('.sn-async-message'),
    notice: el.querySelector('.sn-async-notice'),
    status: el.querySelector('.sn-async-status'),
  };
}

test('sn-async-state reflects state and aria-busy on the host', async () => {
  let { el } = await mountRegion({ delay: '0', 'min-visible': '0' });

  assert.equal(el.getAttribute('data-state'), 'idle');
  assert.equal(el.hasAttribute('aria-busy'), false);

  for (let state of ['loading', 'refreshing']) {
    el.setAttribute('state', state);
    assert.equal(el.getAttribute('data-state'), state);
    assert.equal(el.getAttribute('aria-busy'), 'true', `${state} is busy`);
  }
  for (let state of ['ready', 'empty', 'partial', 'failed', 'idle']) {
    el.state = state;
    assert.equal(el.getAttribute('data-state'), state);
    assert.equal(el.hasAttribute('aria-busy'), false, `${state} is not busy`);
  }
  el.setAttribute('state', 'unknown');
  assert.equal(el.getAttribute('data-state'), 'idle');
  el.remove();
});

test('sn-async-state shows nothing for a fast answer', async () => {
  let { el, placeholder } = await mountRegion({ delay: '60', 'min-visible': '100' });

  el.setAttribute('state', 'loading');
  assert.equal(placeholder.hidden, true);
  await wait(20);
  el.setAttribute('state', 'ready');
  await wait(80);

  assert.equal(placeholder.hidden, true, 'no placeholder for an answer before the delay');
  assert.equal(el.getAttribute('data-state'), 'ready');
  el.remove();
});

test('sn-async-state keeps a shown placeholder for min-visible', async () => {
  let { el, placeholder } = await mountRegion({ delay: '20', 'min-visible': '120' });

  el.setAttribute('state', 'loading');
  await wait(40);
  assert.equal(placeholder.hidden, false, 'placeholder after the delay');
  assert.equal(placeholder.querySelectorAll('sn-skeleton').length, 3, 'three default skeleton rows');

  el.setAttribute('state', 'ready');
  await wait(30);
  assert.equal(placeholder.hidden, false, 'placeholder still held');
  assert.equal(el.getAttribute('data-state'), 'loading');
  assert.equal(el.getAttribute('aria-busy'), 'true');

  await wait(120);
  assert.equal(placeholder.hidden, true);
  assert.equal(el.getAttribute('data-state'), 'ready');
  assert.equal(el.hasAttribute('aria-busy'), false);
  el.remove();
});

test('sn-async-state takes 250 ms delay and 400 ms minimum by default', async () => {
  let { el, placeholder } = await mountRegion();

  el.setAttribute('state', 'loading');
  await wait(200);
  assert.equal(placeholder.hidden, true, 'hidden at 200 ms');
  await wait(100);
  assert.equal(placeholder.hidden, false, 'shown at 300 ms');
  el.setAttribute('state', 'ready');
  await wait(300);
  assert.equal(placeholder.hidden, false, 'held 300 ms after the answer');
  await wait(200);
  assert.equal(placeholder.hidden, true, 'released after 400 ms');
  el.remove();
});

test('sn-async-state takes timings from its tokens when no attribute is set', async () => {
  let { el, placeholder } = await mountRegion();
  el.style.setProperty('--sn-async-state-delay', '0.01s');
  el.style.setProperty('--sn-async-state-min-visible', '10ms');

  el.setAttribute('state', 'loading');
  await wait(40);
  assert.equal(placeholder.hidden, false);
  el.setAttribute('state', 'ready');
  await wait(30);
  assert.equal(placeholder.hidden, true);
  el.remove();
});

test('sn-async-state keeps slotted content while refreshing', async () => {
  let { el, content, progress } = await mountRegion({ delay: '0', 'min-visible': '0' });

  el.setAttribute('state', 'ready');
  el.setAttribute('state', 'refreshing');
  assert.equal(content.parentElement, el, 'content stays in the region');
  assert.equal(progress.hidden, false, 'refresh progress shown');
  assert.equal(progress.getAttribute('aria-hidden'), 'true');

  el.setAttribute('state', 'loading');
  assert.equal(content.parentElement, el, 'content is hidden by state, never removed');
  el.setAttribute('state', 'ready');
  assert.equal(progress.hidden, true);
  el.remove();
});

test('sn-async-state renders host texts for empty, failed and partial views', async () => {
  let { el, message, notice } = await mountRegion({
    delay: '0',
    'min-visible': '0',
    'empty-text': 'Nothing here',
    'failed-text': 'Could not load',
    'partial-text': 'Some sources did not answer',
    'retry-text': 'Retry',
  });

  el.setAttribute('state', 'empty');
  assert.equal(message.hidden, false);
  assert.equal(message.getAttribute('variant'), 'default');
  assert.match(message.textContent, /Nothing here/);

  el.setAttribute('error-text', 'HTTP 500: disk full');
  el.setAttribute('state', 'failed');
  assert.equal(message.getAttribute('variant'), 'error');
  assert.equal(message.getAttribute('role'), 'region', 'the status line is the only announcer');
  assert.match(message.textContent, /Could not load/);
  assert.match(message.textContent, /disk full/);
  let retry = message.querySelector('sn-button');
  assert.equal(retry.hidden, false);
  assert.match(retry.textContent, /Retry/);

  el.removeAttribute('error-text');
  el.setAttribute('state', 'partial');
  assert.equal(message.hidden, true);
  assert.equal(notice.hidden, false);
  assert.equal(notice.getAttribute('variant'), 'warning');
  assert.match(notice.textContent, /Some sources did not answer/);
  el.remove();
});

test('sn-async-state keeps content and shows a refresh-failed notice in the ready state', async () => {
  let { el, content, notice, message } = await mountRegion({
    delay: '0',
    'min-visible': '0',
    'failed-text': 'Refresh failed',
  });

  el.setAttribute('state', 'ready');
  el.setAttribute('error-text', 'timeout');
  assert.equal(notice.hidden, false);
  assert.equal(notice.getAttribute('variant'), 'error');
  assert.match(notice.textContent, /Refresh failed/);
  assert.equal(message.hidden, true);
  assert.equal(content.parentElement, el);
  el.remove();
});

test('sn-async-state retry dispatches async-state-retry', async () => {
  let { el, message } = await mountRegion({
    delay: '0',
    'min-visible': '0',
    'failed-text': 'Could not load',
    'retry-text': 'Retry',
    state: 'failed',
  });
  let targets = [];
  document.body.addEventListener('async-state-retry', (event) => targets.push(event.target));

  message.querySelector('sn-button').click();

  assert.equal(targets.length, 1);
  assert.ok(targets[0] === el, 'the region dispatches a bubbling intent event');
  el.remove();
});

test('sn-async-state shows no retry control without host text', async () => {
  let { el, message } = await mountRegion({ delay: '0', 'min-visible': '0', state: 'failed' });

  assert.equal(message.querySelector('sn-button').hidden, true);
  el.remove();
});

test('sn-async-state renders no text of its own and announces only host status text', async () => {
  let { el, status } = await mountRegion({ delay: '0', 'min-visible': '0' });
  el.querySelector('.host-content').remove();

  for (let state of ['loading', 'refreshing', 'ready', 'empty', 'partial', 'failed']) {
    el.setAttribute('state', state);
    assert.equal(el.textContent.trim(), '', `${state} has no library text`);
  }
  assert.equal(status.getAttribute('role'), 'status');
  el.setAttribute('status-text', 'Loaded 3 files');
  assert.equal(status.textContent, 'Loaded 3 files');
  el.remove();
});

test('sn-skeleton inside a busy region stays out of the accessibility tree', async () => {
  let { el, placeholder } = await mountRegion({ delay: '0', 'min-visible': '0', state: 'loading' });

  for (let skeleton of placeholder.querySelectorAll('sn-skeleton')) {
    assert.equal(skeleton.getAttribute('aria-hidden'), 'true');
    assert.equal(skeleton.hasAttribute('role'), false);
    assert.equal(skeleton.hasAttribute('aria-busy'), false);
  }
  let standalone = document.createElement('sn-skeleton');
  document.body.append(standalone);
  await nextRenderTick();
  assert.equal(standalone.getAttribute('role'), 'progressbar');
  standalone.remove();
  el.remove();
});

test('sn-button loading keeps its tab stop and blocks activation', async () => {
  let host = document.createElement('div');
  let button = document.createElement('sn-button');
  let clicks = 0;
  host.addEventListener('click', () => clicks++);
  host.append(button);
  document.body.append(host);
  await nextRenderTick();

  button.loading = true;
  assert.equal(button.getAttribute('tabindex'), '0');
  button.click();
  let enter = new window.Event('keydown', { bubbles: true, cancelable: true });
  Object.defineProperty(enter, 'key', { value: 'Enter' });
  button.dispatchEvent(enter);
  assert.equal(clicks, 0, 'no activation while loading');

  button.loading = false;
  button.click();
  assert.equal(clicks, 1);
  host.remove();
});

test('sn-empty-state takes its role from the variant and its name from the host', async () => {
  let empty = document.createElement('sn-empty-state');
  empty.setAttribute('label', 'Files');
  document.body.append(empty);
  await nextRenderTick();

  assert.equal(empty.getAttribute('role'), 'region');
  assert.equal(empty.getAttribute('aria-label'), 'Files');
  empty.setAttribute('variant', 'error');
  assert.equal(empty.getAttribute('role'), 'alert');
  empty.removeAttribute('variant');
  assert.equal(empty.getAttribute('role'), 'region');
  empty.removeAttribute('label');
  assert.equal(empty.hasAttribute('aria-label'), false);

  let slotted = document.createElement('sn-empty-state');
  slotted.innerHTML = '<strong slot="title">Title</strong>Body<button slot="action">Act</button>';
  document.body.append(slotted);
  await nextRenderTick();
  assert.equal(slotted.querySelector('.sn-empty-state-title strong')?.textContent, 'Title');
  assert.equal(slotted.querySelector('.sn-empty-state-action button')?.textContent, 'Act');
  empty.remove();
  slotted.remove();
});

test('sn-loading-overlay leaves the accessibility tree after hiding and reports failure', async () => {
  await import('../display/LoadingOverlay/LoadingOverlay.js');
  let region = document.createElement('section');
  let overlay = document.createElement('sn-loading-overlay');
  overlay.setAttribute('label', 'Building graph');
  overlay.setAttribute('failed-text', 'Graph failed');
  region.append(overlay);
  document.body.append(region);
  await nextRenderTick();

  assert.equal(overlay.getAttribute('aria-label'), 'Building graph');
  assert.equal(region.getAttribute('aria-busy'), 'true');

  let completed = false;
  overlay.hide(() => {
    completed = true;
  });
  assert.equal(overlay.hidden, false, 'fading');
  await wait(400);
  assert.equal(completed, true);
  assert.equal(overlay.hidden, true, 'hidden after the fade');
  assert.equal(region.hasAttribute('aria-busy'), false);

  overlay.show();
  assert.equal(overlay.hidden, false);
  assert.equal(region.getAttribute('aria-busy'), 'true');
  overlay.fail();
  assert.equal(overlay.getAttribute('role'), 'alert');
  assert.match(overlay.textContent, /Graph failed/);
  assert.equal(region.hasAttribute('aria-busy'), false);
  region.remove();
});

test('sn-spinner and sn-progress-ring carry styles and a host label', async () => {
  let { Spinner, ProgressRing } = await import('../display/Progress/Progress.js');
  assert.ok(Spinner.rootStyleSheets?.length || Spinner.rootStyles, 'spinner styles');
  assert.ok(ProgressRing.rootStyleSheets?.length || ProgressRing.rootStyles, 'ring styles');

  let spinner = document.createElement('sn-spinner');
  spinner.setAttribute('label', 'Saving');
  document.body.append(spinner);
  await nextRenderTick();
  assert.equal(spinner.getAttribute('aria-label'), 'Saving');
  assert.ok(
    document.adoptedStyleSheets.some((sheet) => sheet.cssText?.includes('.sn-spinner-indicator')),
    'spinner rendered alone adopts its styles',
  );
  spinner.remove();
});

test('sn-toast role follows the variant, takes the dismiss label from the host and emits dismiss', async () => {
  let { ToastRegion } = await import('../display/Toast/Toast.js');
  let region = document.createElement('sn-toast-region');
  document.body.append(region);
  await nextRenderTick();
  assert.equal(region.getAttribute('aria-live'), 'polite');

  let info = ToastRegion.show({ message: 'Saved', duration: 0, dismissLabel: 'Close' });
  let error = ToastRegion.show({ variant: 'error', message: 'Failed', duration: 0 });
  await nextRenderTick();
  assert.equal(info.getAttribute('role'), 'status');
  assert.equal(error.getAttribute('role'), 'alert');
  assert.equal(info.querySelector('.sn-toast-close').getAttribute('aria-label'), 'Close');
  assert.equal(info.querySelector('.sn-toast-card').hasAttribute('role'), false);

  let reasons = [];
  region.addEventListener('dismiss', (event) => reasons.push(event.detail.reason));
  info.querySelector('.sn-toast-close').click();
  error.dismiss();
  assert.deepEqual(reasons, ['close', 'api']);
  region.remove();
});

test('sn-banner running variant renders a built-in cue', async () => {
  await import('../display/Banner/Banner.js');
  let banner = document.createElement('sn-banner');
  banner.setAttribute('variant', 'running');
  banner.textContent = 'Indexing';
  document.body.append(banner);
  await nextRenderTick();

  let cue = banner.querySelector('.sn-banner-cue');
  assert.equal(cue?.localName, 'sn-spinner');
  assert.equal(cue.getAttribute('aria-hidden'), 'true');
  assert.equal(banner.getAttribute('role'), 'status');
  banner.remove();
});
