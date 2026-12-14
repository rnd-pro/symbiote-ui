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

await import('../palette/PaletteBrowser/PaletteBrowser.js');

let item = (name) => ({
  name,
  icon: 'add',
  type: name,
  desc: `${name} node`,
  factory: () => ({ name }),
});

let categories = [
  {
    category: 'Math',
    color: '#888',
    items: [
      item('add'),
    ],
  },
  {
    category: 'Text',
    color: '#888',
    items: [
      item('concat'),
    ],
  },
];

async function mountBrowser() {
  let browser = document.createElement('palette-browser');
  document.body.appendChild(browser);
  await settle();
  browser.setCategories(categories);
  await settle();
  return browser;
}

/**
 * @param {Element} browser
 * @param {string} value
 */
async function search(browser, value) {
  browser.onSearchInput({ target: { value } });
  await settle();
}

let shownCategories = (browser) => [...browser.querySelectorAll('pal-category')].map((category) => ({
  category: category.$.category,
  collapsed: category.hasAttribute('data-collapsed'),
}));

test('a collapsed palette category keeps its state to itself when a search removes the categories before it', async () => {
  let browser = await mountBrowser();
  browser.querySelector('pal-category').onToggle();
  assert.deepEqual(shownCategories(browser), [
    {
      category: 'Math',
      collapsed: true,
    },
    {
      category: 'Text',
      collapsed: false,
    },
  ]);

  await search(browser, 'concat');
  assert.deepEqual(shownCategories(browser), [
    {
      category: 'Text',
      collapsed: false,
    },
  ], 'the Text result stays expanded');
  assert.equal(browser.ref.palSearch.getAttribute('aria-expanded'), 'true', 'the search reports its visible result');
  teardownDom();
});

test('every palette browser names its own result list', async () => {
  let first = await mountBrowser();
  let second = await mountBrowser();
  let firstList = first.ref.palList.id;
  let secondList = second.ref.palList.id;

  assert.notEqual(firstList, secondList);
  assert.equal(first.ref.palSearch.getAttribute('aria-controls'), firstList);
  assert.equal(second.ref.palSearch.getAttribute('aria-controls'), secondList);
  teardownDom();
});
