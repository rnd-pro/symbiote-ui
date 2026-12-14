import { acquireCurrentTestFileLock } from './test-lock.js';
await acquireCurrentTestFileLock(import.meta.url);

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installDom, teardownDom } from './helpers/node-canvas-dom.js';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));

const NODE_SAFE_ENTRIES = [
  'ui/helpers',
  'contracts',
  'layout',
];

const COMPONENT_GROUPS = [
  'canvas',
  'chat',
  'control',
  'display',
  'layout',
  'list',
  'menu',
  'navigation',
  'notifications',
  'surface',
];

// symbiote-ui/layout predates the umbrella subset rule and exports more names than symbiote-ui/ui.
const SUPERSET_ENTRIES = new Set([
  'layout',
]);

/**
 * @param {Record<string, unknown>} entry
 * @param {Record<string, unknown>} umbrella
 * @param {string} subpath
 */
function assertSameBindings(entry, umbrella, subpath) {
  for (let [name, value] of Object.entries(entry)) {
    if (name === 'default') continue;
    if (SUPERSET_ENTRIES.has(subpath) && !(name in umbrella)) continue;
    assert.ok(name in umbrella, `${subpath} export ${name} is also exported by symbiote-ui/ui`);
    assert.equal(value, umbrella[name], `${subpath} export ${name} is the umbrella binding`);
  }
}

test('Node-safe narrow entries import in a process without DOM globals', () => {
  for (let subpath of NODE_SAFE_ENTRIES) {
    let result = spawnSync(process.execPath, [
      '--input-type=module',
      '-e',
      `let entry = await import('symbiote-ui/${subpath}');
      if (globalThis.document !== undefined) throw new Error('document defined');
      console.log(Object.keys(entry).length);`,
    ], {
      cwd: repoRoot,
      encoding: 'utf8',
    });
    assert.equal(result.status, 0, `${subpath} imports without DOM globals\n${result.stderr}`);
    assert.ok(Number(result.stdout.trim()) > 0, `${subpath} has exports`);
  }
});

test('narrow entries share the umbrella bindings and groups register their elements', async () => {
  installDom();
  try {
    let { listComponents } = await import('../manifest/component-registry.js');
    let components = listComponents({ includeInternal: true, includeExperimental: true });
    let catalogTags = new Map(components.map((component) => [component.exportName, component.tagName]));
    let entries = new Map();
    // Groups load before the umbrella, so each one has to register its own elements.
    for (let group of COMPONENT_GROUPS) {
      let subpath = `ui/${group}`;
      let entry = await import(`symbiote-ui/${subpath}`);
      entries.set(subpath, entry);
      let elementExports = Object.entries(entry)
        .filter(([, value]) => typeof value === 'function' && value.prototype instanceof HTMLElement);
      assert.ok(elementExports.length > 0, `${subpath} exports element classes`);
      for (let [name, ElementClass] of elementExports) {
        // Symbiote keeps the tag passed to reg() on the class; plain elements are found in the catalog.
        let tagName = Object.hasOwn(ElementClass, '__tag') ? ElementClass.__tag : catalogTags.get(name);
        assert.ok(tagName, `${subpath} ${name} has a tag`);
        assert.equal(customElements.get(tagName), ElementClass, `${subpath} registers ${tagName}`);
      }
    }
    let umbrella = await import('symbiote-ui/ui');
    for (let subpath of NODE_SAFE_ENTRIES) {
      entries.set(subpath, await import(`symbiote-ui/${subpath}`));
    }
    for (let [subpath, entry] of entries) {
      assertSameBindings(entry, umbrella, subpath);
    }
  } finally {
    teardownDom();
  }
});

test('package and discover advertise the narrow entries', async () => {
  let pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  let { cmdDiscover } = await import('../discover.js');
  let data = await cmdDiscover({});
  let kinds = new Map(data.exports.entrypoints.map((entry) => [entry.specifier, entry.kind]));

  assert.ok(pkg.sideEffects.includes('ui/groups/*.js'), 'component groups keep their registration side effects');
  assert.equal(kinds.get('symbiote-ui/ui/helpers'), 'browser');
  assert.equal(kinds.get('symbiote-ui/contracts'), 'node-safe');
  for (let group of COMPONENT_GROUPS) {
    assert.ok(pkg.exports[`./ui/${group}`], `export ./ui/${group}`);
    assert.equal(kinds.get(`symbiote-ui/ui/${group}`), 'browser-component', `discover kind of ui/${group}`);
  }
});

test('bundlers keep the registration side effects of every module a group re-exports', async () => {
  let pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  for (let group of COMPONENT_GROUPS) {
    let groupFile = path.join(repoRoot, 'ui', 'groups', `${group}.js`);
    let source = await readFile(groupFile, 'utf8');
    for (let [, specifier] of source.matchAll(/from '(\.[^']+)'/g)) {
      let modulePath = path.relative(repoRoot, path.resolve(path.dirname(groupFile), specifier));
      assert.ok(
        pkg.sideEffects.some((pattern) => path.matchesGlob(modulePath, pattern)),
        `package.json sideEffects covers ${modulePath} (re-exported by ui/${group})`,
      );
    }
  }
});
