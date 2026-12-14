/**
 * LayoutRouter route redirect in hash mode, on a minimal window, location and history: the router replaces a
 * redirected route before it publishes it, so URL listeners added after the router read only the replaced route.
 */
import { after, test } from 'node:test';
import assert from 'node:assert/strict';

let globalsBefore = {
  window: globalThis.window,
  location: globalThis.location,
  history: globalThis.history,
};

let fakeLocation = {
  pathname: '/app/',
  search: '?server=demo',
  hash: '#home',
};

function applyUrl(url) {
  let next = new URL(String(url), `http://localhost${fakeLocation.pathname}${fakeLocation.search}${fakeLocation.hash}`);
  fakeLocation.pathname = next.pathname;
  fakeLocation.search = next.search;
  fakeLocation.hash = next.hash;
}

globalThis.window = new EventTarget();
globalThis.location = fakeLocation;
globalThis.history = {
  pushState: (state, title, url) => applyUrl(url),
  replaceState: (state, title, url) => applyUrl(url),
};

let {
  getRoute,
  navigate,
  registerGlobalParam,
  setRouteRedirect,
} = await import('../layout/LayoutRouter/LayoutRouter.js');

after(() => {
  setRouteRedirect(null);
  Object.assign(globalThis, globalsBefore);
});

let toolsOnHome = ({ panel, params }) => {
  if (panel !== 'tools' || !params.project) return null;
  let { project, ...rest } = params;
  return {
    params: rest,
  };
};

registerGlobalParam('project');

test('setRouteRedirect redirects the current URL at once, keeping the page path and search', () => {
  applyUrl('#tools/list?project=p1&tab=all');
  setRouteRedirect(toolsOnHome);

  assert.equal(fakeLocation.hash, '#tools/list?tab=all');
  assert.equal(`${fakeLocation.pathname}${fakeLocation.search}`, '/app/?server=demo');
  assert.deepEqual(getRoute(), {
    panel: 'tools',
    subpath: 'list',
    query: 'tab=all',
  });
});

test('a redirected hashchange reaches later listeners once, on the replaced route', () => {
  let seen = [];
  let listener = () => seen.push(location.hash);
  window.addEventListener('hashchange', listener);
  applyUrl('#tools?project=p2');
  window.dispatchEvent(new Event('hashchange'));
  window.removeEventListener('hashchange', listener);

  assert.deepEqual(seen, [
    '#tools',
  ]);
  assert.equal(getRoute().query, '');
});

test('navigate applies the redirect before it publishes the route', () => {
  let seen = [];
  let listener = () => seen.push(getRoute().query);
  window.addEventListener('hashchange', listener);
  navigate('editor', '', {
    project: 'p3',
  });
  navigate('tools');
  window.removeEventListener('hashchange', listener);

  assert.deepEqual(seen, [
    'project=p3',
    '',
  ]);
  assert.equal(fakeLocation.hash, '#tools');
});
