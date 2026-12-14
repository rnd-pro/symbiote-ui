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

await import('../list/ListItem/ListItem.js');

after(() => teardownDom());

// The label and description are cut to the row width; their full text stays readable as a tooltip.
test('sn-list-item keeps its label and description as tooltips', async () => {
  let item = document.createElement('sn-list-item');
  document.body.appendChild(item);
  await settle();
  item.setItem({
    label: 'release-pipeline-with-a-very-long-name-that-the-row-cuts',
    description: 'Builds, tests and publishes every package of the workspace',
  });
  await settle();

  assert.equal(item.querySelector('.sn-list-item-label').title, 'release-pipeline-with-a-very-long-name-that-the-row-cuts');
  assert.equal(item.querySelector('.sn-list-item-description').title, 'Builds, tests and publishes every package of the workspace');
  item.remove();
});
