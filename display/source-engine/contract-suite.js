// Cases every source engine must pass. Runner-neutral: node:test, a browser page or any other runner passes an
// assert object with ok, equal and deepEqual, plus a function that returns an empty, attached container.
import {
  SOURCE_DIFF_METHODS,
  SOURCE_ENGINE_CONTRACT_VERSION,
  SOURCE_VIEW_METHODS,
  isSourceEngine,
  missingHandleMethods,
} from './contract.js';

export const CONTRACT_SAMPLE_TEXT = [
  'export function add(a, b) {',
  '  return a + b;',
  '}',
  '',
  'export function sub(a, b) {',
  '  return a - b;',
  '}',
].join('\n');

export const CONTRACT_SAMPLE_DIFF = {
  path: 'lib/math.js',
  repository: 'example/library',
  revision: 'abc1234',
  hunks: [
    {
      header: '@@ -1,3 +1,4 @@',
      lines: [
        {
          type: 'normal',
          originalLineNumber: 1,
          modifiedLineNumber: 1,
          content: 'export function add(a, b) {',
        },
        {
          type: 'deletion',
          originalLineNumber: 2,
          modifiedLineNumber: null,
          content: '  return a + b;',
        },
        {
          type: 'addition',
          originalLineNumber: null,
          modifiedLineNumber: 2,
          content: '  // sum',
        },
        {
          type: 'addition',
          originalLineNumber: null,
          modifiedLineNumber: 3,
          content: '  return a + b;',
        },
        {
          type: 'normal',
          originalLineNumber: 3,
          modifiedLineNumber: 4,
          content: '}',
        },
      ],
    },
    {
      header: '@@ -20,2 +21,2 @@ export function sub',
      lines: [
        {
          type: 'deletion',
          originalLineNumber: 20,
          modifiedLineNumber: null,
          content: '  return a - b;',
        },
        {
          type: 'addition',
          originalLineNumber: null,
          modifiedLineNumber: 21,
          content: '  return b - a;',
        },
        {
          type: 'normal',
          originalLineNumber: 21,
          modifiedLineNumber: 22,
          content: '}',
        },
      ],
    },
  ],
};

let wait = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

export const sourceEngineContractCases = Object.freeze([
  {
    name: 'engine declares the contract version and both mounts',
    run: async ({ engine, assert }) => {
      assert.ok(isSourceEngine(engine));
      assert.equal(engine.contract, SOURCE_ENGINE_CONTRACT_VERSION);
    },
  },
  {
    name: 'view handle implements every view method and starts read-only',
    run: async ({ engine, assert, createContainer }) => {
      let container = createContainer();
      let view = engine.mountView(container, {
        document: {
          text: CONTRACT_SAMPLE_TEXT,
          language: 'js',
          path: 'lib/math.js',
        },
      });
      assert.deepEqual(missingHandleMethods(view, SOURCE_VIEW_METHODS), []);
      assert.equal(view.isReadOnly(), true);
      assert.equal(view.getDocument().text, CONTRACT_SAMPLE_TEXT);
      assert.ok(container.childNodes.length > 0);
      view.dispose();
    },
  },
  {
    name: 'view replaces its document and keeps the path and revision',
    run: async ({ engine, assert, createContainer }) => {
      let view = engine.mountView(createContainer(), {
        document: {
          text: 'one',
        },
      });
      view.setDocument({
        text: 'two\nthree',
        language: 'plain',
        path: 'notes.txt',
        revision: 'r2',
      });
      let document = view.getDocument();
      assert.equal(document.text, 'two\nthree');
      assert.equal(document.path, 'notes.txt');
      assert.equal(document.revision, 'r2');
      view.dispose();
    },
  },
  {
    name: 'view reveals a line within the document and moves the selection there',
    run: async ({ engine, assert, createContainer }) => {
      let view = engine.mountView(createContainer(), {
        document: {
          text: CONTRACT_SAMPLE_TEXT,
          language: 'js',
        },
      });
      assert.equal(view.revealLine(5), 5);
      assert.equal(view.getSelection().startLine, 5);
      assert.equal(view.revealLine(999), 7);
      assert.equal(view.revealLine(0), 1);
      view.dispose();
    },
  },
  {
    name: 'view reports the position of its selection head with the line text',
    run: async ({ engine, assert, createContainer }) => {
      let view = engine.mountView(createContainer(), {
        document: {
          text: CONTRACT_SAMPLE_TEXT,
          language: 'js',
        },
      });
      view.revealLine(5);
      assert.deepEqual(view.positionAt(), {
        line: 5,
        column: 1,
        text: 'export function sub(a, b) {',
      });
      view.dispose();
    },
  },
  {
    name: 'view reports selection changes and comment requests by line',
    run: async ({ engine, assert, createContainer }) => {
      let selections = [];
      let requests = [];
      let view = engine.mountView(createContainer(), {
        document: {
          text: CONTRACT_SAMPLE_TEXT,
          language: 'js',
        },
        onSelectionChange: (range) => selections.push(range),
        onCommentRequest: (request) => requests.push(request),
      });
      view.setSelection({
        startLine: 2,
        endLine: 3,
      });
      await wait();
      assert.deepEqual(view.getSelection(), {
        startLine: 2,
        endLine: 3,
      });
      assert.ok(selections.some((range) => range.startLine === 2 && range.endLine === 3));
      view.requestComment();
      assert.equal(requests.length, 1);
      assert.equal(requests[0].startLine, 2);
      assert.equal(requests[0].endLine, 3);
      view.dispose();
    },
  },
  {
    name: 'view accepts line decorations and ignores invalid ones',
    run: async ({ engine, assert, createContainer }) => {
      let view = engine.mountView(createContainer(), {
        document: {
          text: CONTRACT_SAMPLE_TEXT,
          language: 'js',
        },
      });
      let count = view.setDecorations([
        {
          kind: 'diagnostic',
          startLine: 2,
          severity: 'warning',
          message: 'Missing JSDoc',
        },
        {
          kind: 'comment',
          startLine: 5,
          endLine: 6,
        },
        {
          kind: 'diagnostic',
          startLine: 0,
        },
      ]);
      assert.equal(count, 2);
      assert.equal(view.setDecorations([]), 0);
      view.dispose();
    },
  },
  {
    name: 'view dispose empties its container',
    run: async ({ engine, assert, createContainer }) => {
      let container = createContainer();
      let view = engine.mountView(container, {
        document: {
          text: 'x',
        },
      });
      view.dispose();
      assert.equal(container.childNodes.length, 0);
    },
  },
  {
    name: 'diff handle implements every diff method and lists one chunk per hunk',
    run: async ({ engine, assert, createContainer }) => {
      let diff = engine.mountDiff(createContainer(), {
        diff: CONTRACT_SAMPLE_DIFF,
        layout: 'unified',
      });
      assert.deepEqual(missingHandleMethods(diff, SOURCE_DIFF_METHODS), []);
      let chunks = diff.getChunks();
      assert.equal(chunks.length, 2);
      assert.equal(chunks[1].header, '@@ -20,2 +21,2 @@ export function sub');
      assert.equal(chunks[1].modifiedStart, 21);
      assert.equal(diff.revealChunk(1), true);
      assert.equal(diff.revealChunk(5), false);
      diff.dispose();
    },
  },
  {
    name: 'diff switches between unified and side-by-side layouts',
    run: async ({ engine, assert, createContainer }) => {
      let diff = engine.mountDiff(createContainer(), {
        diff: CONTRACT_SAMPLE_DIFF,
        layout: 'unified',
      });
      assert.equal(diff.getLayout(), 'unified');
      assert.equal(diff.setLayout('side-by-side'), 'side-by-side');
      assert.equal(diff.getLayout(), 'side-by-side');
      assert.equal(diff.setLayout('unknown'), 'side-by-side');
      assert.equal(diff.getChunks().length, 2);
      diff.dispose();
    },
  },
  {
    name: 'diff comment requests carry side, real lines and the hunk header',
    run: async ({ engine, assert, createContainer }) => {
      let requests = [];
      let diff = engine.mountDiff(createContainer(), {
        diff: CONTRACT_SAMPLE_DIFF,
        layout: 'side-by-side',
        onCommentRequest: (request) => requests.push(request),
      });
      diff.requestComment({
        side: 'modified',
        startLine: 21,
      });
      diff.requestComment({
        side: 'original',
        startLine: 2,
      });
      assert.equal(requests.length, 2);
      assert.deepEqual(requests[0], {
        side: 'modified',
        startLine: 21,
        endLine: 21,
        hunkIndex: 1,
        hunkHeader: '@@ -20,2 +21,2 @@ export function sub',
      });
      assert.equal(requests[1].side, 'original');
      assert.equal(requests[1].hunkIndex, 0);
      assert.equal(requests[1].hunkHeader, '@@ -1,3 +1,4 @@');
      diff.dispose();
    },
  },
  {
    name: 'diff replaces its data and dispose empties the container',
    run: async ({ engine, assert, createContainer }) => {
      let container = createContainer();
      let diff = engine.mountDiff(container, {
        diff: CONTRACT_SAMPLE_DIFF,
      });
      diff.setDiff({
        path: 'one.js',
        hunks: [CONTRACT_SAMPLE_DIFF.hunks[0]],
      });
      assert.equal(diff.getChunks().length, 1);
      diff.dispose();
      assert.equal(container.childNodes.length, 0);
    },
  },
]);

/**
 * Runs every case in order and collects the results; a runner without per-case tests (a browser page) uses this.
 * @param {{ engine: any, assert: any, createContainer: () => HTMLElement }} context
 */
export async function runSourceEngineContract(context) {
  let results = [];
  for (let item of sourceEngineContractCases) {
    try {
      await item.run(context);
      results.push({
        name: item.name,
        ok: true,
      });
    } catch (error) {
      results.push({
        name: item.name,
        ok: false,
        error: String(error?.stack || error),
      });
    }
  }
  return results;
}
