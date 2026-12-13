import { acquireCurrentTestFileLock } from './test-lock.js';
await acquireCurrentTestFileLock(import.meta.url);

// A dialog closed by the browser (Escape) settles its promise with the dismiss value and leaves the page.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseHTML } from 'linkedom';

let { window } = parseHTML('<!doctype html><html><body></body></html>');
let { document } = window;
let createElement = document.createElement.bind(document);

// linkedom has no HTMLDialogElement: emulate the modal open state and the queued close event.
document.createElement = (tagName, options) => {
  let element = createElement(tagName, options);
  if (String(tagName).toLowerCase() !== 'dialog') return element;
  Object.defineProperty(element, 'open', {
    get: () => element.hasAttribute('open'),
  });
  element.showModal = () => element.setAttribute('open', '');
  element.close = () => {
    if (!element.open) return;
    element.removeAttribute('open');
    setTimeout(() => element.dispatchEvent(new window.Event('close')), 0);
  };
  return element;
};
Object.assign(globalThis, {
  window,
  document,
});

let { uiAlert, uiConfirm, uiPrompt } = await import('../ui/dialogs.js');

function openDialog() {
  let dialogs = document.querySelectorAll('dialog');
  assert.equal(dialogs.length, 1, 'one dialog is open');
  return dialogs[0];
}

function pressEscape(dialog) {
  let cancel = new window.Event('cancel', {
    cancelable: true,
  });
  dialog.dispatchEvent(cancel);
  if (!cancel.defaultPrevented) dialog.close();
}

let dismissCases = [
  {
    name: 'uiConfirm',
    open: () => uiConfirm('Remove?'),
    expected: false,
  },
  {
    name: 'uiPrompt',
    open: () => uiPrompt('Name?', 'draft'),
    expected: null,
  },
  {
    name: 'uiAlert',
    open: () => uiAlert('Done'),
    expected: undefined,
  },
];

for (let { name, open, expected } of dismissCases) {
  test(`${name} settles with ${String(expected)} on Escape and removes the dialog`, {
    timeout: 2000,
  }, async () => {
    let result = open();
    pressEscape(openDialog());
    assert.equal(await result, expected);
    assert.equal(document.querySelectorAll('dialog').length, 0);
  });
}

test('the cancel event settles before a delayed close event', {
  timeout: 2000,
}, async () => {
  let result = uiConfirm('Remove?');
  openDialog().dispatchEvent(new window.Event('cancel', {
    cancelable: true,
  }));
  assert.equal(await result, false);
  assert.equal(document.querySelectorAll('dialog').length, 0);
});

test('a button choice settles once, before the close event', {
  timeout: 2000,
}, async () => {
  let result = uiConfirm('Remove?');
  let dialog = openDialog();
  dialog.querySelector('[data-dialog-action="confirm"]').click();
  assert.equal(await result, true);
  assert.equal(document.querySelectorAll('dialog').length, 0);

  let prompt = uiPrompt('Name?', 'draft');
  let promptDialog = openDialog();
  promptDialog.querySelector('[data-dialog-input]').value = 'final';
  promptDialog.querySelector('[data-dialog-action="confirm"]').click();
  assert.equal(await prompt, 'final');
  assert.equal(document.querySelectorAll('dialog').length, 0);
});
