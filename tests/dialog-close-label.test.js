import { acquireCurrentTestFileLock } from './test-lock.js';
await acquireCurrentTestFileLock(import.meta.url);

import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import {
  installDom,
  settle,
  teardownDom,
} from './helpers/node-canvas-dom.js';
import { configureLocalization } from '../locale/index.js';

installDom();

await import('../surface/Dialog/Dialog.js');

after(() => {
  configureLocalization({ locale: 'en' });
  teardownDom();
});

async function mountDialog(closeLabel) {
  let dialog = document.createElement('sn-dialog');
  if (closeLabel != null) {
    dialog.setAttribute('close-label', closeLabel);
  }
  document.body.appendChild(dialog);
  await settle();
  return dialog;
}

test('sn-dialog names its close button from the host close-label', async () => {
  let dialog = await mountDialog('Закрыть');
  let button = dialog.querySelector('.sn-dialog-close-btn');

  assert.equal(button.getAttribute('aria-label'), 'Закрыть');
  assert.equal(button.getAttribute('title'), 'Закрыть');

  dialog.setAttribute('close-label', 'Cerrar');
  await settle();
  assert.equal(button.getAttribute('aria-label'), 'Cerrar');
  dialog.remove();
});

test('sn-dialog falls back to the dialog.close catalog text of the active locale', async () => {
  configureLocalization({ locale: 'ru' });
  let dialog = await mountDialog();

  assert.equal(dialog.querySelector('.sn-dialog-close-btn').getAttribute('aria-label'), 'Закрыть диалог');
  dialog.remove();
  configureLocalization({ locale: 'en' });
});
