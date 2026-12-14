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

let testWindow = null;

function installDom() {
  if (testWindow) {
    testWindow.document.body.innerHTML = '';
    return;
  }
  let { window } = parseHTML('<!doctype html><html><body></body></html>');
  testWindow = window;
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
  window.getComputedStyle = () => ({
    lineHeight: '19px',
    paddingTop: '12px',
  });
}

let tick = async () => {
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
};

function deferred() {
  let resolve;
  let reject;
  let promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return {
    promise,
    resolve,
    reject,
  };
}

installDom();

let contract = await import('../display/source-engine/contract.js');
let { sourceEngineContractCases, CONTRACT_SAMPLE_DIFF } = await import('../display/source-engine/contract-suite.js');
let { createTestSourceEngine, createFailingSourceEngineLoad } = await import('../display/source-engine/test-double.js');
let { configureLocalization, resetLocalization } = await import('../locale/index.js');
await import('../display/SourceViewer/SourceViewer.js');
await import('../display/SourceDiff/SourceDiff.js');

let createContainer = () => {
  let element = document.createElement('div');
  document.body.append(element);
  return element;
};

for (let item of sourceEngineContractCases) {
  test(`source engine contract (test double): ${item.name}`, async () => {
    installDom();
    await item.run({
      engine: createTestSourceEngine(),
      assert,
      createContainer,
    });
  });
}

test('contract: diff documents map every document line to its real line and hunk', () => {
  let diff = contract.normalizeEngineDiff(CONTRACT_SAMPLE_DIFF);
  let documents = contract.createDiffDocuments(diff);
  assert.equal(documents.original.split('\n').length, 5);
  assert.equal(documents.modified.split('\n').length, 6);
  assert.deepEqual(documents.originalLines, [1, 2, 3, 20, 21]);
  assert.deepEqual(documents.modifiedLines, [1, 2, 3, 4, 21, 22]);
  assert.deepEqual(documents.modifiedHunks, [0, 0, 0, 0, 1, 1]);
  assert.deepEqual(documents.hunkStarts.map((start) => start.modifiedLine), [1, 5]);
  assert.equal(diff.repository, 'example/library');
  assert.equal(diff.revision, 'abc1234');
});

test('contract: anchors keep repository, revision, path, side, lines and hunk header', () => {
  let anchor = contract.createSourceAnchor({
    repository: 'example/library',
    revision: 'abc1234',
    path: 'lib/math.js',
  }, {
    side: 'original',
    startLine: 9,
    endLine: 4,
    hunkIndex: 1,
    hunkHeader: '@@ -1 +1 @@',
  });
  assert.deepEqual(anchor, {
    repository: 'example/library',
    revision: 'abc1234',
    path: 'lib/math.js',
    side: 'original',
    startLine: 4,
    endLine: 9,
    hunkIndex: 1,
    hunkHeader: '@@ -1 +1 @@',
  });
  assert.equal(contract.createSourceAnchor({}, {
    side: 'nowhere',
    line: 3,
  }).side, 'modified');
});

test('contract: lint messages become diagnostic decorations', () => {
  let decorations = contract.diagnosticsToDecorations([
    {
      line: 3,
      severity: 2,
      message: 'Unexpected var',
      ruleId: 'no-var',
    },
    {
      line: 0,
      severity: 1,
      message: 'ignored',
    },
  ]);
  assert.equal(decorations.length, 1);
  assert.equal(decorations[0].severity, 'error');
  assert.equal(decorations[0].message, 'no-var: Unexpected var');
});

test('contract: one shared load per loader; a failed load stays failed', async () => {
  let calls = 0;
  let engine = createTestSourceEngine();
  let load = contract.createSourceEngineLoader(() => {
    calls++;
    return {
      default: engine,
    };
  });
  assert.equal(await load(), engine);
  assert.equal(await load(), engine);
  assert.equal(calls, 1);

  let failing = contract.createSourceEngineLoader(createFailingSourceEngineLoad());
  await assert.rejects(failing(), /blocked/);
  await assert.rejects(failing(), /blocked/);
  let wrong = contract.createSourceEngineLoader(() => ({}));
  await assert.rejects(wrong(), /sn-source-engine-v1/);
});

test('source-viewer: the basic viewer shows the file while the engine loads, then the engine takes it', async () => {
  installDom();
  let viewer = document.createElement('source-viewer');
  document.body.append(viewer);
  await tick();
  let engine = createTestSourceEngine();
  let pending = deferred();
  let states = [];
  viewer.addEventListener(contract.SOURCE_ENGINE_EVENTS.state, (event) => states.push(event.detail.state));
  viewer.setSourceEngine(contract.createSourceEngineLoader(() => pending.promise));
  assert.equal(viewer.getSourceEngineState().state, 'basic');

  viewer.showFile({
    path: 'lib/math.js',
    raw: 'let a = 1;\nlet b = 2;\n',
    repository: 'example/library',
    revision: 'abc1234',
  });
  await tick();
  assert.equal(viewer.getAttribute('engine-state'), 'loading');
  assert.equal(viewer.hasAttribute('engine-active'), false);
  assert.match(viewer.getCodeBlock().$.code, /let a = 1/);
  assert.ok(viewer.$.engineNote.length > 0);

  pending.resolve(engine);
  await tick();
  assert.equal(viewer.getAttribute('engine-state'), 'ready');
  assert.equal(viewer.hasAttribute('engine-active'), true);
  assert.equal(viewer.$.engineNote, '');
  assert.equal(viewer.getCodeBlock().$.code, '');
  assert.equal(viewer.querySelector('.sv-engine pre').textContent, 'let a = 1;\nlet b = 2;\n');
  assert.deepEqual(states, ['loading', 'ready']);

  viewer.scrollToLine(2);
  assert.deepEqual(viewer.getSelection(), {
    startLine: 2,
    endLine: 2,
  });
  viewer.setDiagnostics([
    {
      line: 1,
      severity: 1,
      message: 'warn',
    },
  ]);

  let anchors = [];
  viewer.addEventListener(contract.SOURCE_ENGINE_EVENTS.comment, (event) => anchors.push(event.detail.anchor));
  viewer._engine.handle.requestComment();
  assert.equal(anchors[0].repository, 'example/library');
  assert.equal(anchors[0].revision, 'abc1234');
  assert.equal(anchors[0].path, 'lib/math.js');
  assert.equal(anchors[0].startLine, 2);

  viewer.showFile({
    path: 'README.md',
    raw: '# Title',
  });
  assert.equal(viewer.hasAttribute('engine-active'), false);
  assert.equal(viewer.getSelection(), null);
});

test('source-viewer: a failed engine load keeps the basic viewer and says so', async () => {
  installDom();
  let viewer = document.createElement('source-viewer');
  viewer.setAttribute('engine-failed-text', 'Basic view only');
  document.body.append(viewer);
  await tick();
  viewer.setSourceEngine(contract.createSourceEngineLoader(createFailingSourceEngineLoad()));
  viewer.showFile({
    path: 'lib/math.js',
    raw: 'let a = 1;',
  });
  await tick();
  assert.equal(viewer.getAttribute('engine-state'), 'failed');
  assert.equal(viewer.hasAttribute('engine-active'), false);
  assert.equal(viewer.$.engineNote, 'Basic view only');
  assert.match(viewer.getCodeBlock().$.code, /let a = 1/);
  let scrolled = [];
  viewer.querySelector('.cb-scroll').scrollTo = (options) => scrolled.push(options);
  viewer.scrollToLine(1);
  assert.equal(scrolled.length, 1);
  assert.equal(viewer.getSelection(), null);
});

test('sn-source-diff: comment controls are keyboard reachable and carry the anchor', async () => {
  installDom();
  let diff = document.createElement('sn-source-diff');
  diff.setAttribute('readonly', '');
  diff.setAttribute('commentable', '');
  document.body.append(diff);
  await tick();
  diff.setDiffData(CONTRACT_SAMPLE_DIFF);
  await tick();

  assert.equal(diff.querySelectorAll('.sn-source-diff-hunk-btn[data-action="accept"]').length, 0);
  let hunkButtons = [...diff.querySelectorAll('.sn-source-diff-hunk-btn[data-action="comment"]')];
  assert.equal(hunkButtons.length, 2);
  assert.equal(hunkButtons[0].hasAttribute('tabindex'), false);
  assert.ok(hunkButtons[0].getAttribute('aria-label'));
  let lineButtons = [...diff.querySelectorAll('.sn-source-diff-comment-btn')];
  assert.ok(lineButtons.length > 0);
  assert.ok(lineButtons.every((button) => button.getAttribute('tabindex') === '-1' && button.getAttribute('aria-label')));

  let details = [];
  diff.addEventListener('sn-diff-comment-add', (event) => details.push(event.detail));
  hunkButtons[1].dispatchEvent(new Event('click', {
    bubbles: true,
  }));
  assert.deepEqual(details[0].anchor, {
    repository: 'example/library',
    revision: 'abc1234',
    path: 'lib/math.js',
    side: 'modified',
    startLine: 21,
    endLine: 22,
    hunkIndex: 1,
    hunkHeader: '@@ -20,2 +21,2 @@ export function sub',
  });
  assert.equal(details[0].repository, 'example/library');
  assert.equal(details[0].hunkHeader, '@@ -20,2 +21,2 @@ export function sub');

  let deletion = lineButtons.find((button) => button.dataset.side === 'original');
  deletion.dispatchEvent(new Event('click', {
    bubbles: true,
  }));
  assert.equal(details[1].side, 'original');
  assert.equal(details[1].startLine, 2);
  assert.equal(details[1].hunkHeader, '@@ -1,3 +1,4 @@');

  let focused = null;
  lineButtons[1].focus = () => {
    focused = lineButtons[1];
  };
  let keydown = new Event('keydown', {
    bubbles: true,
  });
  keydown.key = 'ArrowDown';
  keydown.preventDefault = () => {};
  hunkButtons[0].dispatchEvent(keydown);
  assert.equal(focused, null);
  lineButtons[0].dispatchEvent(keydown);
  assert.equal(focused, lineButtons[1]);
});

test('sn-source-diff: readonly without commentable hides comment controls; side-by-side uses equal code columns', async () => {
  installDom();
  let diff = document.createElement('sn-source-diff');
  diff.setAttribute('readonly', '');
  document.body.append(diff);
  await tick();
  diff.setDiffData(CONTRACT_SAMPLE_DIFF);
  diff.setLayout('side-by-side');
  await tick();
  assert.equal(diff.querySelectorAll('.sn-source-diff-comment-btn, .sn-source-diff-hunk-btn').length, 0);
  let cols = [...diff.querySelectorAll('.sn-source-diff-side-by-side col')];
  assert.equal(cols.length, 4);
  assert.deepEqual(cols.map((col) => col.className), [
    'sn-source-diff-gutter-col',
    '',
    'sn-source-diff-gutter-col',
    '',
  ]);
});

test('sn-source-diff: text comes from the locale catalog', async () => {
  installDom();
  configureLocalization({
    locale: 'ru',
  });
  try {
    let diff = document.createElement('sn-source-diff');
    document.body.append(diff);
    await tick();
    diff.setDiffData(CONTRACT_SAMPLE_DIFF);
    await tick();
    assert.equal(diff.$.layoutText, 'Рядом');
    assert.equal(diff.$.acceptAllText, 'Принять все');
    assert.equal(diff.$.statsText, '+3 -2 строк');
    assert.equal(diff.querySelector('.sn-source-diff-hunk-btn[data-action="accept"]').getAttribute('aria-label'), 'Принять фрагмент');
  } finally {
    resetLocalization();
  }
  let source = await import('node:fs/promises').then((fs) => Promise.all([
    fs.readFile(new URL('../display/SourceDiff/SourceDiff.tpl.js', import.meta.url), 'utf8'),
    fs.readFile(new URL('../display/SourceDiff/source-diff-render.js', import.meta.url), 'utf8'),
  ]));
  for (let text of ['Accept All', 'Reject All', 'Request Changes', 'Side-by-Side', 'Accept hunk', 'No diff content']) {
    assert.ok(source.every((file) => !file.includes(text)), text);
  }
});

test('sn-source-diff: the engine takes the diff once loaded and follows the layout', async () => {
  installDom();
  let engine = createTestSourceEngine();
  let diff = document.createElement('sn-source-diff');
  diff.setAttribute('readonly', '');
  document.body.append(diff);
  await tick();
  diff.setSourceEngine(contract.createSourceEngineLoader(() => engine));
  diff.setDiffData(CONTRACT_SAMPLE_DIFF);
  assert.ok(diff.querySelector('.sn-source-diff-table'));
  await tick();
  assert.equal(diff.hasAttribute('engine-active'), true);
  assert.equal(diff.getChunks().length, 2);
  assert.equal(diff.revealChunk(1), true);
  assert.equal(diff.revealChunk(2), false);
  diff.setLayout('side-by-side');
  assert.equal(engine.calls.filter((call) => call.name === 'mountDiff').length, 1);
  assert.equal(diff.getSourceEngineState().engine, 'test-double');

  diff.setAttribute('commentable', '');
  let mounts = engine.calls.filter((call) => call.name === 'mountDiff');
  assert.equal(mounts.length, 2, 'a comment option change remounts the engine');
  assert.equal(mounts[1].args[0].commentable, true);
  assert.equal(diff.hasAttribute('engine-active'), true);

  let failing = document.createElement('sn-source-diff');
  document.body.append(failing);
  await tick();
  failing.setSourceEngine(contract.createSourceEngineLoader(createFailingSourceEngineLoad()));
  failing.setDiffData(CONTRACT_SAMPLE_DIFF);
  await tick();
  assert.equal(failing.getAttribute('engine-state'), 'failed');
  assert.ok(failing.querySelector('.sn-source-diff-table'));
  assert.ok(failing.$.engineNote);

  let revealed = [];
  let hunk = failing.querySelector('.sn-source-diff-hunk[data-hunk-index="1"]');
  hunk.scrollIntoView = (options) => revealed.push(options);
  assert.equal(failing.revealChunk(1), true, 'the basic table scrolls to the hunk');
  assert.deepEqual(revealed, [
    {
      block: 'start',
    },
  ]);
  assert.equal(failing.revealChunk(-1), false);
});
