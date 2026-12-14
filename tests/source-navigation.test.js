import { acquireCurrentTestFileLock } from './test-lock.js';
await acquireCurrentTestFileLock(import.meta.url);

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseHTML } from 'linkedom';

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
  CSSStyleSheet: class {
    replaceSync(text) {
      this.cssText = text;
    }
  },
});
window.document.adoptedStyleSheets = [];
window.HTMLElement.prototype.scrollTo ??= function scrollTo() {};
window.getComputedStyle = () => ({
  lineHeight: '19px',
  paddingTop: '12px',
});

function keydown(key, extra = {}) {
  return Object.assign(new window.Event('keydown', {
    bubbles: true,
  }), {
    key,
    ...extra,
  });
}

let tick = async () => {
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
};

let contract = await import('../display/source-engine/contract.js');
let { createTestSourceEngine } = await import('../display/source-engine/test-double.js');
let { searchQuickOpenItems } = await import('../navigation/quick-open-utils.js');
await import('../display/SourceViewer/SourceViewer.js');

test('symbolAt: finds the identifier around a column, or ending right before it', () => {
  let line = '  routeCheck: runtimeRouteCheck(run, runtimeTasks) ?? run.routeCheck,';
  let column = line.indexOf('runtimeRouteCheck') + 5;
  assert.deepEqual(contract.symbolAt(line, column), {
    name: 'runtimeRouteCheck',
    startColumn: line.indexOf('runtimeRouteCheck') + 1,
    endColumn: line.indexOf('runtimeRouteCheck') + 'runtimeRouteCheck'.length + 1,
  });
  assert.equal(contract.symbolAt(line, line.indexOf('(') + 1).name, 'runtimeRouteCheck');
  assert.equal(contract.symbolAt(line, 1), null);
  assert.equal(contract.symbolAt('let $value_2 = 1;', 6).name, '$value_2');
  assert.equal(contract.symbolAt('x = 42;', 6), null);
  assert.equal(contract.symbolAt('', 1), null);
});

test('createNavigationRequest: names the symbol with the document path and position', () => {
  let request = contract.createNavigationRequest({
    path: 'src/a.js',
    repository: 'example/library',
    revision: 'abc1234',
  }, {
    line: 3,
    column: 6,
    text: 'call(helper);',
  }, 'references');
  assert.deepEqual(request, {
    kind: 'references',
    symbol: 'helper',
    path: 'src/a.js',
    repository: 'example/library',
    revision: 'abc1234',
    line: 3,
    column: 6,
  });
  assert.equal(contract.createNavigationRequest({}, null, 'definition'), null);
  assert.equal(contract.createNavigationRequest({}, {
    line: 1,
    column: 1,
    text: 'helper',
  }, 'rename'), null);
});

test('source-viewer: F12 and Shift+F12 send navigation requests for the symbol at the engine caret', async () => {
  document.body.innerHTML = '';
  let viewer = document.createElement('source-viewer');
  document.body.append(viewer);
  await tick();
  viewer.setSourceEngine(contract.createSourceEngineLoader(() => createTestSourceEngine()));
  viewer.showFile({
    path: 'src/board.js',
    raw: 'import { check } from "./check.js";\nlet value = check(run);\n',
    revision: 'r1',
  });
  await tick();
  await tick();
  assert.equal(viewer.hasAttribute('engine-active'), true);
  viewer._engine.handle.setSelection({
    startLine: 2,
    endLine: 2,
    column: 14,
  });

  let requests = [];
  viewer.addEventListener(contract.SOURCE_ENGINE_EVENTS.navigate, (event) => requests.push(event.detail));
  viewer.querySelector('.sv-engine').dispatchEvent(keydown('F12'));
  viewer.querySelector('.sv-engine').dispatchEvent(keydown('F12', {
    shiftKey: true,
  }));
  assert.deepEqual(requests.map((request) => [request.kind, request.symbol, request.path, request.line, request.revision]), [
    ['definition', 'check', 'src/board.js', 2, 'r1'],
    ['references', 'check', 'src/board.js', 2, 'r1'],
  ]);
  assert.deepEqual(viewer.positionAt(), {
    line: 2,
    column: 14,
    text: 'let value = check(run);',
  });
});

test('source-viewer: a line revealed while the engine loads is shown once it takes the file', async () => {
  document.body.innerHTML = '';
  let viewer = document.createElement('source-viewer');
  document.body.append(viewer);
  await tick();
  let resolveEngine;
  viewer.setSourceEngine(contract.createSourceEngineLoader(() => new Promise((resolve) => {
    resolveEngine = resolve;
  })));
  viewer.showFile({
    path: 'src/long.js',
    raw: Array.from({
      length: 40,
    }, (_, index) => `line${index + 1}`).join('\n'),
  });
  viewer.revealLine(19);
  await tick();
  resolveEngine(createTestSourceEngine());
  await tick();
  await tick();
  assert.equal(viewer.hasAttribute('engine-active'), true);
  assert.deepEqual(viewer.getSelection(), {
    startLine: 19,
    endLine: 19,
  });
});

// A jump reloads the viewer's content, so the host returns focus to the code for the next F12 or Back key.
test('source-viewer: focusCode focuses the engine view, or the basic viewer text', async () => {
  document.body.innerHTML = '';
  let viewer = document.createElement('source-viewer');
  document.body.append(viewer);
  await tick();
  let focused = [];
  let scroll = viewer.getCodeBlock().querySelector('.cb-scroll');
  scroll.focus = () => focused.push('basic');
  viewer.showFile({
    path: 'src/basic.js',
    raw: 'let a = 1;\n',
  });
  viewer.focusCode();
  viewer.setSourceEngine(contract.createSourceEngineLoader(() => createTestSourceEngine()));
  viewer.showFile({
    path: 'src/engine.js',
    raw: 'let b = 2;\n',
  });
  await tick();
  await tick();
  assert.equal(viewer.hasAttribute('engine-active'), true);
  viewer._engine.handle.focus = () => focused.push('engine');
  viewer.focusCode();
  assert.deepEqual(focused, [
    'basic',
    'engine',
  ]);
});

test('quick open ranking: a name prefix, then a name match at a word start, before scattered matches', () => {
  let files = [
    'src/node/audit-runner.js',
    'src/node/run-preparation.js',
    'src/node/workflow-run-controls.js',
    'src/node/workflow-board-service.js',
    'packages/pool/src/run-controls.js',
  ];
  let ranked = searchQuickOpenItems(files, 'run-contr').map((result) => result.item.value);
  assert.deepEqual(ranked.slice(0, 2), [
    'packages/pool/src/run-controls.js',
    'src/node/workflow-run-controls.js',
  ]);
  assert.ok(ranked.indexOf('src/node/workflow-run-controls.js') < ranked.indexOf('src/node/audit-runner.js') || !ranked.includes('src/node/audit-runner.js'));
  assert.equal(searchQuickOpenItems(files, 'workflow-board-service.js')[0].item.value, 'src/node/workflow-board-service.js');
  assert.equal(searchQuickOpenItems(files, 'node/run-prep')[0].item.value, 'src/node/run-preparation.js');
  assert.deepEqual(searchQuickOpenItems(files, 'zzz'), []);
});
