import { acquireCurrentTestFileLock } from './test-lock.js';
await acquireCurrentTestFileLock(import.meta.url);

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, get, request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { DESKTOP_PROTOCOL, captureWebview, getServiceStatus, isDesktop } from '../desktop/index.js';
import { announceService, localSecret, readServices, watchParentProcess } from '../desktop/node.js';
import { createMcpHttpHandler, loopbackRefusal, MCP_SESSION_HEADER, RPC_ERRORS, rpcFailure } from '../mcp/http.js';
import { createPageRelay } from '../webmcp/relay-server.js';

/**
 * @param {(request: import('node:http').IncomingMessage, response: import('node:http').ServerResponse) => void} handler
 */
async function listen(handler) {
  let server = createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    server,
    port: /** @type {import('node:net').AddressInfo} */ (server.address()).port,
  };
}

/**
 * @param {number} port
 * @param {string} path
 * @param {{ method?: string, headers?: Record<string, string>, body?: unknown }} [options]
 */
function call(port, path, { method = 'POST', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    let outgoing = httpRequest({
      host: '127.0.0.1',
      port,
      path,
      method,
      headers: {
        'content-type': 'application/json',
        ...headers,
      },
    }, (response) => {
      let text = '';
      response.on('data', (chunk) => {
        text += chunk;
      });
      response.on('end', () => resolve({
        status: response.statusCode,
        headers: response.headers,
        body: text ? JSON.parse(text) : null,
      }));
    });
    outgoing.on('error', reject);
    outgoing.end(body === undefined ? undefined : JSON.stringify(body));
  });
}

test('desktop bridge answers null in a plain browser and calls the plugin in a desktop window', async () => {
  assert.equal(isDesktop(), false);
  assert.equal(await captureWebview(), null);
  assert.equal(await getServiceStatus(), null);
  let calls = [];
  globalThis.__TAURI__ = {
    core: {
      invoke: async (command, args) => {
        calls.push([
          command,
          args,
        ]);
        return command.endsWith('service_status') ? {
          protocol: DESKTOP_PROTOCOL,
          id: 'service',
        } : {
          mimeType: 'image/png',
        };
      },
    },
  };
  try {
    assert.equal(isDesktop(), true);
    assert.equal((await captureWebview({
      x: 0,
      y: 0,
      width: 10,
      height: 10,
    })).mimeType, 'image/png');
    assert.equal((await getServiceStatus('service')).id, 'service');
    assert.deepEqual(calls.map(([command]) => command), [
      'plugin:symbiote-desktop|capture_webview',
      'plugin:symbiote-desktop|service_status',
    ]);
    globalThis.__TAURI__.core.invoke = async () => ({
      protocol: DESKTOP_PROTOCOL + 1,
    });
    await assert.rejects(getServiceStatus(), /protocol/);
  } finally {
    delete globalThis.__TAURI__;
  }
});

test('service discovery lists running services only and removes an entry', () => {
  let dir = mkdtempSync(join(tmpdir(), 'symbiote-desktop-'));
  try {
    let remove = announceService({
      dir,
      entry: {
        url: 'http://127.0.0.1:4100/',
        name: 'one',
      },
    });
    writeFileSync(join(dir, '999999-4101.json'), JSON.stringify({
      pid: 999999,
      started: new Date().toISOString(),
      url: 'http://127.0.0.1:4101/',
    }));
    assert.deepEqual(readServices(dir).map((entry) => entry.name), [
      'one',
    ]);
    remove();
    assert.deepEqual(readServices(dir), []);
    assert.deepEqual(readServices(join(dir, 'missing')), []);
  } finally {
    rmSync(dir, {
      recursive: true,
      force: true,
    });
  }
});

test('parent watch reports a parent that is gone and ignores a missing pid', async () => {
  let stop = watchParentProcess({
    pid: '',
    onGone: () => assert.fail('no parent to watch'),
  });
  stop();
  await new Promise((resolve) => {
    watchParentProcess({
      pid: 999999,
      onGone: resolve,
    });
  });
});

test('a local secret override is returned without touching the store', () => {
  assert.equal(localSecret({
    service: 'unused',
    account: 'unused',
    label: 'unused',
    file: join(tmpdir(), 'unused-secret'),
    override: 'given',
  }), 'given');
});

test('MCP handler guards loopback and token, keeps sessions and answers JSON-RPC', async () => {
  let token = 'secret';
  let handler = createMcpHttpHandler({
    serverInfo: {
      name: 'test',
      version: '1.0.0',
    },
    instructions: () => 'read the guide first',
    authorize: (request) => loopbackRefusal(request, {
      token,
      tokenHint: 'ask for the token',
    }),
    createSession: () => ({
      calls: 0,
    }),
    methods: {
      'tools/list': () => ({
        tools: [],
      }),
      'tools/call': (params, session) => {
        if (params.name !== 'count') throw rpcFailure(RPC_ERRORS.invalidParams, 'unknown tool');
        session.calls += 1;
        return {
          content: [
            {
              type: 'text',
              text: String(session.calls),
            },
          ],
        };
      },
    },
  });
  let { server, port } = await listen(handler);
  try {
    let authorization = {
      authorization: `Bearer ${token}`,
    };
    let refused = await call(port, '/mcp', {
      body: {},
    });
    assert.equal(refused.status, 401);
    assert.equal(refused.body.error, 'ask for the token');
    assert.equal((await call(port, '/mcp', {
      headers: {
        ...authorization,
        origin: 'http://example.com',
      },
      body: {},
    })).status, 403);
    let initialized = await call(port, '/mcp', {
      headers: authorization,
      body: {
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-03-26',
        },
      },
    });
    let session = initialized.headers[MCP_SESSION_HEADER];
    assert.ok(session);
    assert.equal(initialized.body.result.protocolVersion, '2025-03-26');
    assert.equal(initialized.body.result.instructions, 'read the guide first');
    assert.deepEqual(initialized.body.result.capabilities, {
      tools: {},
    });
    assert.equal((await call(port, '/mcp', {
      headers: authorization,
      body: {
        jsonrpc: '2.0',
        id: 2,
        method: 'ping',
      },
    })).status, 400);
    let inSession = {
      ...authorization,
      [MCP_SESSION_HEADER]: session,
    };
    let counted = await call(port, '/mcp', {
      headers: inSession,
      body: [
        {
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: {
            name: 'count',
          },
        },
        {
          jsonrpc: '2.0',
          method: 'notifications/initialized',
        },
      ],
    });
    assert.equal(counted.body.length, 1);
    assert.equal(counted.body[0].result.content[0].text, '1');
    let failed = await call(port, '/mcp', {
      headers: inSession,
      body: {
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: {
          name: 'other',
        },
      },
    });
    assert.equal(failed.body.error.code, RPC_ERRORS.invalidParams);
    let missing = await call(port, '/mcp', {
      headers: inSession,
      body: {
        jsonrpc: '2.0',
        id: 5,
        method: 'prompts/list',
      },
    });
    assert.equal(missing.body.error.code, RPC_ERRORS.methodNotFound);
    assert.equal((await call(port, '/mcp', {
      method: 'DELETE',
      headers: inSession,
    })).status, 200);
  } finally {
    server.close();
  }
});

test('page relay forwards a call to the open page and returns its answer', async () => {
  let relay = createPageRelay({
    timeoutMs: 2000,
    noPage: 'open the page',
  });
  await assert.rejects(relay.call('tool', {}), /open the page/);
  let { server, port } = await listen((request, response) => relay.handle(new URL(request.url, 'http://x').pathname, request, response));
  try {
    let page = await new Promise((resolve) => get({
      host: '127.0.0.1',
      port,
      path: '/relay/events',
    }, resolve));
    let events = '';
    page.on('data', (chunk) => {
      events += chunk;
      let match = /event: call\ndata: (.+)\n/.exec(events);
      if (!match) return;
      events = '';
      let { id, input } = JSON.parse(match[1]);
      call(port, '/relay/result', {
        body: {
          id,
          result: input.value * 2,
        },
      });
    });
    while (!relay.attached) await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(await relay.call('double', {
      value: 21,
    }), 42);
    assert.throws(() => relay.emit('call', {}), /belongs to the relay/);
    page.destroy();
  } finally {
    relay.close();
    server.close();
  }
});

test('discover and the export map advertise the desktop entrypoints', async () => {
  let { cmdDiscover } = await import('../discover.js');
  let pkg = JSON.parse(await (await import('node:fs/promises')).readFile(new URL('../package.json', import.meta.url), 'utf8'));
  let entrypoints = new Map((await cmdDiscover({})).exports.entrypoints.map((entry) => [entry.specifier, entry.kind]));
  for (let [subpath, kind] of [
    ['desktop', 'browser'],
    ['desktop/node', 'node-safe'],
    ['mcp/http', 'node-safe'],
    ['webmcp/relay-server', 'node-safe'],
    ['webmcp/relay-client', 'browser'],
  ]) {
    assert.ok(pkg.exports[`./${subpath}`], `missing export ./${subpath}`);
    assert.equal(entrypoints.get(`symbiote-ui/${subpath}`), kind);
  }
});
