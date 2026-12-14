import { acquireCurrentTestFileLock } from './test-lock.js';
await acquireCurrentTestFileLock(import.meta.url);

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

import { HEADER_FAMILY_TOKENS, HEADER_TOKENS } from '../themes/header-levels.js';

const ROOT = new URL('../', import.meta.url);
const SKIPPED_DIRS = new Set(['node_modules', 'tests', 'site', 'demo', 'docs', 'crates', 'scripts', 'themes']);
const HEADER_ALIAS = /^var\(--sn-(header-|[a-z-]+-header-|[a-z-]+-title-)/;

function themeModules() {
  return readdirSync(new URL('themes/', ROOT)).filter((name) => name.endsWith('.js') && !/\.(css|tpl)\.js$/.test(name));
}

function componentStyleFiles(dir = ROOT, prefix = '') {
  let files = [];
  for (let entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIPPED_DIRS.has(entry.name) && !entry.name.startsWith('.')) {
        files.push(...componentStyleFiles(new URL(`${entry.name}/`, dir), `${prefix}${entry.name}/`));
      }
    } else if (entry.name.endsWith('.css.js')) {
      files.push(`${prefix}${entry.name}`);
    }
  }
  return files;
}

test('every exported theme keeps the header tokens it declares on the header levels', async () => {
  let checked = 0;
  for (let name of themeModules()) {
    let module = await import(new URL(`themes/${name}`, ROOT).href);
    for (let [exportName, value] of Object.entries(module)) {
      let tokens = value?.tokens;
      if (!tokens || typeof tokens !== 'object') continue;
      checked += 1;
      for (let [token, expected] of Object.entries(HEADER_TOKENS)) {
        if (!(token in tokens)) continue;
        assert.equal(tokens[token], expected, `${name} ${exportName} overrides ${token}`);
      }
    }
  }
  assert.ok(checked > 0, 'no theme definitions found');
});

test('component styles read the header family tokens and never redefine them', () => {
  let header = Object.keys(HEADER_TOKENS).map((token) => token.replace(/[-]/g, '\\-')).join('|');
  let declaration = new RegExp(`(${header})\\s*:\\s*([^;]+);`, 'g');
  for (let file of componentStyleFiles()) {
    let source = readFileSync(new URL(file, ROOT), 'utf8');
    for (let [, token, value] of source.matchAll(declaration)) {
      assert.match(value.trim(), HEADER_ALIAS, `${file} sets ${token} to ${value.trim()}`);
    }
  }
});

test('the header families of the library components alias a header level', () => {
  let families = [
    '--sn-layout-header-min-height',
    '--sn-layout-header-title-size',
    '--sn-list-detail-header-min-height',
    '--sn-list-detail-title-weight',
    '--sn-list-detail-title-transform',
    '--sn-tree-panel-toolbar-block-size',
    '--sn-tree-panel-title-transform',
    '--sn-kanban-title-size',
    '--sn-source-header-block-size',
    '--sn-card-title-size',
  ];
  for (let token of families) {
    assert.match(HEADER_FAMILY_TOKENS[token] || '', /^var\(--sn-header-(panel|pane|section)-/, token);
  }
});
