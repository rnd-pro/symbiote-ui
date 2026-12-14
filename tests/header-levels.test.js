import { acquireCurrentTestFileLock } from './test-lock.js';
await acquireCurrentTestFileLock(import.meta.url);

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { DEFAULT_PROVIDER_THEME } from '../themes/default-provider.js';
import { createCascadeTheme } from '../themes/cascade-theme.js';
import { HEADER_FAMILY_TOKENS, HEADER_LEVEL_TOKENS, HEADER_TOKENS } from '../themes/header-levels.js';

const LEVEL_NAME = /^--sn-header-(panel|pane|section)-/;

test('header families alias a header level token', () => {
  for (let [name, value] of Object.entries(HEADER_FAMILY_TOKENS)) {
    let match = /^var\((--sn-header-[a-z-]+)\)$/.exec(value);
    assert.ok(match, `${name} must alias a header level token, got ${value}`);
    assert.ok(match[1] in HEADER_LEVEL_TOKENS, `${name} aliases unknown level token ${match[1]}`);
  }
  for (let name of Object.keys(HEADER_LEVEL_TOKENS)) {
    assert.match(name, LEVEL_NAME);
  }
});

test('the default provider and the cascade theme carry the same header tokens', () => {
  let states = [
    {},
    { mode: 'light' },
    { density: 120, type: 110, heading: 120 },
    { themeVariant: 'modern', outline: 60 },
  ];
  for (let [name, value] of Object.entries(HEADER_TOKENS)) {
    assert.equal(DEFAULT_PROVIDER_THEME.tokens[name], value, `default provider ${name}`);
    for (let state of states) {
      assert.equal(createCascadeTheme(state).tokens[name], value, `cascade theme ${JSON.stringify(state)} ${name}`);
    }
  }
});

test('default-provider.css mirrors the header tokens', () => {
  let css = readFileSync(new URL('../themes/default-provider.css', import.meta.url), 'utf8');
  for (let [name, value] of Object.entries(HEADER_TOKENS)) {
    assert.ok(css.includes(`  ${name}: ${value};`), `${name}: ${value} missing from default-provider.css`);
    assert.equal(css.split(`  ${name}:`).length, 2, `${name} declared more than once in default-provider.css`);
  }
});

test('section labels are sentence case and pane titles keep the widget geometry', () => {
  assert.equal(HEADER_LEVEL_TOKENS['--sn-header-section-title-transform'], 'none');
  assert.equal(HEADER_LEVEL_TOKENS['--sn-header-pane-title-transform'], 'none');
  assert.equal(HEADER_LEVEL_TOKENS['--sn-header-pane-min-height'], 'calc(36px * var(--sn-theme-density))');
});

test('list-detail headers share one block size and one heading structure', () => {
  let css = readFileSync(new URL('../list/ListDetailShell/ListDetailShell.css.js', import.meta.url), 'utf8');
  let tpl = readFileSync(new URL('../list/ListDetailShell/ListDetailShell.tpl.js', import.meta.url), 'utf8');
  assert.match(css, /block-size: var\(--sn-list-detail-header-min-height\);/);
  assert.doesNotMatch(css, /min-height: var\(--sn-list-detail-header-min-height\)/);
  assert.equal(tpl.match(/<header class="sn-list-detail-header">/g)?.length, 2);
  assert.equal(tpl.match(/<span class="sn-list-detail-heading">/g)?.length, 2);
});

test('tree panel, source viewer and kanban headers take their level from the header tokens', () => {
  let tree = readFileSync(new URL('../tree/TreePanel/TreePanel.css.js', import.meta.url), 'utf8');
  let source = readFileSync(new URL('../display/SourceViewer/SourceViewer.css.js', import.meta.url), 'utf8');
  let kanban = readFileSync(new URL('../board/KanbanBoard/KanbanBoard.css.js', import.meta.url), 'utf8');
  assert.equal(HEADER_FAMILY_TOKENS['--sn-tree-panel-toolbar-block-size'], 'var(--sn-header-pane-min-height)');
  assert.equal(HEADER_FAMILY_TOKENS['--sn-source-header-block-size'], 'var(--sn-header-pane-min-height)');
  assert.equal(HEADER_FAMILY_TOKENS['--sn-tree-panel-title-transform'], 'var(--sn-header-section-title-transform)');
  assert.equal(HEADER_FAMILY_TOKENS['--sn-kanban-title-size'], 'var(--sn-header-section-title-size)');
  assert.match(tree, /block-size: var\(--sn-tree-panel-toolbar-block-size\);/);
  assert.match(tree, /text-transform: var\(--sn-tree-panel-title-transform\);/);
  assert.doesNotMatch(tree, /uppercase/);
  assert.match(source, /block-size: var\(--sn-source-header-block-size,/);
  assert.match(kanban, /font-size: var\(--sn-kanban-title-size/);
});
