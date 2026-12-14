import { acquireCurrentTestFileLock } from './test-lock.js';
await acquireCurrentTestFileLock(import.meta.url);

import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import {
  installDom,
  settle,
  teardownDom,
} from './helpers/node-canvas-dom.js';

installDom();

let { configureLocalization, resetLocalization } = await import('../locale/index.js');
await import('../tree/TreePanel/TreePanel.js');

after(() => {
  resetLocalization();
  teardownDom();
});

/**
 * @param {Record<string, string>} attributes
 */
async function mountPanel(attributes = {}) {
  let panel = document.createElement('sn-tree-panel');
  for (let [name, value] of Object.entries(attributes)) panel.setAttribute(name, value);
  document.body.appendChild(panel);
  await settle();
  return panel;
}

test('tree panel filter input is named by filter-label, or by its placeholder text', async () => {
  let named = await mountPanel({
    'filter-placeholder': 'Filter files...',
    'filter-label': 'Filter files',
  });
  let unnamed = await mountPanel({
    'filter-placeholder': 'Filter files...',
  });

  assert.equal(named.ref.filter.getAttribute('aria-label'), 'Filter files');
  assert.equal(unnamed.ref.filter.getAttribute('aria-label'), 'Filter files...');
  named.remove();
  unnamed.remove();
});

test('tree panel names its region in the active locale when it has no title', async () => {
  configureLocalization({ locale: 'ru' });
  let panel = await mountPanel();
  let titled = await mountPanel({
    title: 'Файлы',
  });

  assert.equal(panel.getAttribute('aria-label'), 'Дерево навигации');
  assert.equal(titled.getAttribute('aria-label'), 'Файлы');
  panel.remove();
  titled.remove();
  resetLocalization();
});
