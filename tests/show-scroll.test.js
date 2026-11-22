import test from 'node:test';
import assert from 'node:assert/strict';
import { aimFor, resolveScrollAnchor, scrollContainers } from '../chat/show-scroll.js';

test('a small target is centred in the readable area, not in the window', () => {
  const area = { top: 100, bottom: 600 };
  const { current, aim } = aimFor({ top: 300, height: 40 }, area, { innerHeight: 800 });
  assert.equal(current, 320);
  assert.equal(aim, 350);
});

test('without an area the whole window is the area', () => {
  const { current, aim } = aimFor({ top: 300, height: 40 }, null, { innerHeight: 800 });
  assert.equal(current, 320);
  assert.equal(aim, 400);
});

test('a target taller than the area starts at the top of the area', () => {
  const area = { top: 100, bottom: 400 };
  const { current, aim } = aimFor({ top: 500, height: 900 }, area, { innerHeight: 800 });
  assert.equal(current, 500);
  assert.equal(aim, 112);
});

test('a target without its own box is replaced by the block after it', () => {
  const block = { offsetHeight: 80, classList: { contains: () => false } };
  const target = {
    offsetHeight: 0,
    nextElementSibling: block,
    classList: { contains: (name) => name === 'portfolio-tour-target' },
  };
  assert.equal(resolveScrollAnchor(target), block);
});

test('scrollable containers are collected from the target up to the window, the window last', () => {
  const doc = { scrollingElement: { scrollHeight: 2000, clientHeight: 800, scrollWidth: 0, clientWidth: 0, name: 'window' } };
  const panel = { scrollHeight: 900, clientHeight: 300, scrollWidth: 0, clientWidth: 0, name: 'panel', parentElement: null };
  const target = { parentElement: panel };
  panel.parentElement = { scrollHeight: 100, clientHeight: 100, scrollWidth: 0, clientWidth: 0, parentElement: null };
  const found = scrollContainers(target, doc).map((element) => element.name);
  assert.deepEqual(found, ['panel', 'window']);
});
