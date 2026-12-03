import { acquireCurrentTestFileLock } from './test-lock.js';
await acquireCurrentTestFileLock(import.meta.url);

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { build } from 'esbuild';
import { createServer } from 'node:http';
import { createReadStream, existsSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';

const repoRoot = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const CHROME_ENDPOINT_TIMEOUT_MS = 30000;
const BROWSER_SMOKE_TIMEOUT_MS = 180000;
const SHOWCASE_BROWSER_SMOKE_TIMEOUT_MS = 200000;
const browserPackageConsumerRoot = process.env.SYMBIOTE_UI_PACKAGE_CONSUMER_ROOT
  ? path.resolve(process.env.SYMBIOTE_UI_PACKAGE_CONSUMER_ROOT)
  : repoRoot;
const browserPackageRoot = browserPackageConsumerRoot === repoRoot
  ? repoRoot
  : path.join(browserPackageConsumerRoot, 'node_modules', 'symbiote-ui');
const BROWSER_LAUNCH_ATTEMPTS = Math.max(
  1,
  Number.parseInt(process.env.SYMBIOTE_UI_BROWSER_LAUNCH_ATTEMPTS || '1', 10) || 1
);
const allowSystemChrome = process.env.SYMBIOTE_UI_ALLOW_SYSTEM_CHROME === '1';
const managedChromeCandidates = [
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
  '/Applications/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].filter(Boolean);
const unsupportedMacChromeCandidates = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Google Chrome Dev.app/Contents/MacOS/Google Chrome Dev',
  '/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary',
].filter(Boolean);
let sharedChromeSession;
let sharedChromeSessionPromise;

function findChrome() {
  if (process.env.CHROME_BIN) {
    if (!existsSync(process.env.CHROME_BIN)) {
      throw new Error(`CHROME_BIN does not exist: ${process.env.CHROME_BIN}`);
    }
    return process.env.CHROME_BIN;
  }

  const managedChrome = managedChromeCandidates.find((candidate) => existsSync(candidate));
  if (managedChrome) return managedChrome;

  const systemChrome = unsupportedMacChromeCandidates.find((candidate) => existsSync(candidate));
  if (systemChrome && allowSystemChrome) return systemChrome;
  if (systemChrome) {
    throw new Error([
      'Browser smoke requires a managed Chrome binary.',
      `Found unsupported macOS Chrome app launcher: ${systemChrome}`,
      'Install Chrome for Testing or Chromium, or set CHROME_BIN to a standalone browser executable.',
      'To force the unsupported system launcher for local diagnosis only, set SYMBIOTE_UI_ALLOW_SYSTEM_CHROME=1.',
    ].join('\n'));
  }

  throw new Error([
    'Browser smoke requires a managed Chrome binary.',
    'No managed Chrome binary was found.',
    'Install Chrome for Testing or Chromium, or set CHROME_BIN to a standalone browser executable.',
  ].join('\n'));
}

function assertBrowserSmokeRuntime() {
  assert.equal(
    typeof WebSocket,
    'function',
    'Browser smoke requires global WebSocket support to drive the Chrome DevTools Protocol.'
  );
}

function withTimeout(promise, timeoutMs, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${timeoutMs}ms`)), timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function cssNumber(value) {
  const match = String(value || '').match(/-?\d+(?:\.\d+)?/);
  return match ? Number.parseFloat(match[0]) : Number.NaN;
}

function parseComputedRgb(value) {
  const match = String(value || '').match(/rgba?\(([^)]+)\)/);
  assert.ok(match, `expected computed rgb/rgba color, got ${value}`);
  const parts = match[1]
    .replaceAll(',', ' ')
    .split(/[ /\t]+/)
    .filter(Boolean);
  return parts.slice(0, 3).map(Number);
}

function relativeLuminance(rgb) {
  const channels = rgb.map((channel) => {
    const value = channel / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
}

function contrastRatio(foreground, background) {
  const a = relativeLuminance(parseComputedRgb(foreground));
  const b = relativeLuminance(parseComputedRgb(background));
  const lighter = Math.max(a, b);
  const darker = Math.min(a, b);
  return (lighter + 0.05) / (darker + 0.05);
}

function readSinglePixelPng(data) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  assert.ok(data.subarray(0, 8).equals(signature), 'expected PNG screenshot bytes');
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let idat = [];
  while (offset < data.length) {
    let length = data.readUInt32BE(offset);
    let type = data.toString('ascii', offset + 4, offset + 8);
    let payload = data.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') {
      width = payload.readUInt32BE(0);
      height = payload.readUInt32BE(4);
      bitDepth = payload[8];
      colorType = payload[9];
    } else if (type === 'IDAT') {
      idat.push(payload);
    } else if (type === 'IEND') {
      break;
    }
    offset += length + 12;
  }
  assert.deepEqual({ width, height, bitDepth }, { width: 1, height: 1, bitDepth: 8 });
  assert.ok(colorType === 2 || colorType === 6, `expected RGB/RGBA screenshot, got PNG color type ${colorType}`);
  let raw = inflateSync(Buffer.concat(idat));
  assert.ok(raw.length >= (colorType === 6 ? 5 : 4), 'expected one filtered PNG pixel');
  return { r: raw[1], g: raw[2], b: raw[3], a: colorType === 6 ? raw[4] : 255 };
}

// Decode a screenshot far enough to prove what it shows: the size, and the
// colour at sampled points. A blank canvas or a failed render produces one or
// two colours, which is exactly what these checks reject.
function readScreenshotSamples(data) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  assert.ok(data.subarray(0, 8).equals(signature), 'expected PNG screenshot bytes');
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  let idat = [];
  while (offset < data.length) {
    let length = data.readUInt32BE(offset);
    let type = data.toString('ascii', offset + 4, offset + 8);
    let payload = data.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') {
      width = payload.readUInt32BE(0);
      height = payload.readUInt32BE(4);
      bitDepth = payload[8];
      colorType = payload[9];
      interlace = payload[12];
    } else if (type === 'IDAT') {
      idat.push(payload);
    } else if (type === 'IEND') {
      break;
    }
    offset += length + 12;
  }
  assert.equal(interlace, 0, 'expected a non-interlaced screenshot');
  assert.equal(bitDepth, 8, 'expected 8-bit screenshot samples');
  assert.ok(colorType === 2 || colorType === 6, `expected RGB/RGBA screenshot, got PNG color type ${colorType}`);
  let channels = colorType === 6 ? 4 : 3;
  let stride = width * channels;
  let raw = inflateSync(Buffer.concat(idat));
  let previous = Buffer.alloc(stride);
  let current = Buffer.alloc(stride);
  const at = (x, y) => {
    let rowStart = y * (stride + 1);
    let filter = raw[rowStart];
    let row = Buffer.from(raw.subarray(rowStart + 1, rowStart + 1 + stride));
    for (let i = 0; i < stride; i += 1) {
      let a = i >= channels ? row[i - channels] : 0;
      let b = previous[i];
      let c = i >= channels ? previous[i - channels] : 0;
      if (filter === 1) row[i] = (row[i] + a) & 0xff;
      else if (filter === 2) row[i] = (row[i] + b) & 0xff;
      else if (filter === 3) row[i] = (row[i] + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) {
        let p = a + b - c;
        let pa = Math.abs(p - a);
        let pb = Math.abs(p - b);
        let pc = Math.abs(p - c);
        let pred = pa <= pb && pa <= pc ? a : (pb <= pc ? b : c);
        row[i] = (row[i] + pred) & 0xff;
      }
    }
    previous = row;
    return [row[x * channels], row[x * channels + 1], row[x * channels + 2]];
  };
  const sample = (x, y) => { current = at(x, y); return { x, y, rgb: current }; };
  const distinct = new Set();
  for (let y = 4; y < height; y += Math.max(1, Math.floor(height / 60))) {
    for (let x = 4; x < width; x += Math.max(1, Math.floor(width / 60))) {
      distinct.add(at(x, y).join(','));
    }
  }
  return { width, height, sample, distinctColors: distinct.size };
}

function contentType(filePath) {
  if (filePath.endsWith('.html')) return 'text/html; charset=utf-8';
  if (filePath.endsWith('.js')) return 'text/javascript; charset=utf-8';
  if (filePath.endsWith('.json')) return 'application/json; charset=utf-8';
  if (filePath.endsWith('.css')) return 'text/css; charset=utf-8';
  if (filePath.endsWith('.svg')) return 'image/svg+xml';
  if (filePath.endsWith('.wav')) return 'audio/wav';
  return 'application/octet-stream';
}

function silentWav(durationMs, sampleRate = 8000) {
  let sampleCount = Math.ceil(sampleRate * durationMs / 1000);
  let dataSize = sampleCount * 2;
  let buffer = Buffer.alloc(44 + dataSize);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataSize, 40);
  return buffer;
}

async function createStaticServer(root = repoRoot) {
  const staticRoot = path.resolve(root);
  const server = createServer(async (request, response) => {
    try {
      const requestUrl = new URL(request.url || '/', 'http://127.0.0.1');
      const decodedPath = decodeURIComponent(requestUrl.pathname);
      // robla's presenter visuals are served from its installed package, under a fixed prefix.
      const roblaPrefix = '/__robla/player/visual/';
      const roblaRoot = path.join(repoRoot, 'node_modules', 'robla', 'src', 'player', 'visual');
      const filePath = decodedPath.startsWith(roblaPrefix)
        ? path.normalize(path.join(roblaRoot, decodedPath.slice(roblaPrefix.length)))
        : path.normalize(path.join(staticRoot, decodedPath));
      const allowedRoot = decodedPath.startsWith(roblaPrefix) ? roblaRoot : staticRoot;
      if (!filePath.startsWith(allowedRoot)) {
        response.writeHead(403);
        response.end('Forbidden');
        return;
      }
      const fileStat = await stat(filePath);
      if (!fileStat.isFile()) {
        response.writeHead(404);
        response.end('Not found');
        return;
      }
      response.writeHead(200, { 'content-type': contentType(filePath) });
      createReadStream(filePath).pipe(response);
    } catch (error) {
      response.writeHead(error?.code === 'ENOENT' ? 404 : 500);
      response.end(error?.code === 'ENOENT' ? 'Not found' : 'Server error');
    }
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });

  return {
    url: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

async function reservePort() {
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

function waitForChromeEndpoint(chrome, timeoutMs = 10000, remoteDebuggingPort = 0) {
  return new Promise((resolve, reject) => {
    let output = '';
    let done = false;
    const finish = (callback, value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      callback(value);
    };
    const timer = setTimeout(() => {
      finish(reject, new Error(`Chrome DevTools endpoint was not reported. output:\n${output}`));
    }, timeoutMs);

    const onData = (chunk) => {
      output += chunk.toString();
      const match = output.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (!match) return;
      finish(resolve, match[1]);
    };

    chrome.stdout?.on('data', onData);
    chrome.stderr?.on('data', onData);

    const pollEndpoint = async () => {
      if (!remoteDebuggingPort || done) return;
      try {
        const response = await fetch(`http://127.0.0.1:${remoteDebuggingPort}/json/version`);
        if (response.ok) {
          const data = await response.json();
          if (data.webSocketDebuggerUrl) {
            finish(resolve, data.webSocketDebuggerUrl);
            return;
          }
        }
      } catch {
        // Chrome is still starting.
      }
      if (!done) setTimeout(pollEndpoint, 80);
    };
    pollEndpoint();

    chrome.once('error', (error) => {
      finish(reject, error);
    });

    chrome.once('exit', (code, signal) => {
      finish(
        reject,
        new Error(`Chrome exited before DevTools endpoint was ready: code=${code ?? 'null'} signal=${signal ?? 'none'}\n${output}`)
      );
    });
  });
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isProcessAlive(pid) {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function waitForChromeExit(chrome, timeoutMs = 2500) {
  if (!chrome || !isProcessAlive(chrome.pid)) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, timeoutMs);
    chrome.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

async function stopChrome(chrome) {
  if (!chrome) return;
  if (isProcessAlive(chrome.pid)) {
    chrome.kill('SIGTERM');
    await waitForChromeExit(chrome, 3000);
  }
  if (isProcessAlive(chrome.pid)) {
    try {
      process.kill(chrome.pid, 'SIGKILL');
    } catch {
      // The process may have exited between the liveness check and SIGKILL.
    }
    await waitForChromeExit(chrome, 1500);
  }
}

async function createChromeSession(chromePath, label, attempts = BROWSER_LAUNCH_ATTEMPTS) {
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const userDataDir = await mkdtemp(path.join(tmpdir(), 'symbiote-ui-chrome-'));
    const remoteDebuggingPort = await reservePort();
    const chrome = spawn(chromePath, [
      '--headless=new',
      '--disable-background-networking',
      '--disable-gpu',
      '--disable-sync',
      '--hide-scrollbars',
      '--no-default-browser-check',
      '--no-first-run',
      '--remote-debugging-address=127.0.0.1',
      `--remote-debugging-port=${remoteDebuggingPort}`,
      `--user-data-dir=${userDataDir}`,
      'about:blank',
    ], { stdio: ['ignore', 'pipe', 'pipe'] });

    try {
      const endpoint = await withTimeout(
        waitForChromeEndpoint(chrome, CHROME_ENDPOINT_TIMEOUT_MS, remoteDebuggingPort),
        CHROME_ENDPOINT_TIMEOUT_MS,
        `${label} Chrome DevTools endpoint`
      );
      return { chrome, userDataDir, endpoint };
    } catch (error) {
      lastError = error;
      await stopChrome(chrome);
      await rm(userDataDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
      if (attempt < attempts) await delay(500 * attempt);
    }
  }
  throw lastError;
}

async function launchChromeSession(chromePath, label, attempts = BROWSER_LAUNCH_ATTEMPTS) {
  if (sharedChromeSession && isProcessAlive(sharedChromeSession.chrome?.pid)) {
    return sharedChromeSession;
  }
  if (!sharedChromeSessionPromise) {
    sharedChromeSessionPromise = createChromeSession(chromePath, label, attempts)
      .then((session) => {
        sharedChromeSession = session;
        return session;
      })
      .catch((error) => {
        sharedChromeSessionPromise = undefined;
        throw error;
      });
  }
  return sharedChromeSessionPromise;
}

async function closeChromeSession(session) {
  if (!session) return;
  if (session === sharedChromeSession) return;
  await stopChrome(session.chrome);
  await rm(session.userDataDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  await delay(1000);
}

after(async () => {
  const session = sharedChromeSession;
  sharedChromeSession = undefined;
  sharedChromeSessionPromise = undefined;
  await closeChromeSession(session);
});

function createCdpClient(wsUrl, onClose) {
  const socket = new WebSocket(wsUrl);
  let nextId = 1;
  const pending = new Map();
  const events = new Map();

  const opened = new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', reject, { once: true });
  });

  socket.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      const { resolve, reject } = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) {
        reject(new Error(`${message.error.message}: ${message.error.data || ''}`));
      } else {
        resolve(message.result || {});
      }
      return;
    }
    if (message.method && events.has(message.method)) {
      for (const listener of events.get(message.method)) listener(message.params || {});
    }
  });

  return {
    async send(method, params = {}) {
      await opened;
      const id = nextId++;
      const promise = new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
      });
      socket.send(JSON.stringify({ id, method, params }));
      return promise;
    },
    waitFor(method, timeoutMs = 15000) {
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          cleanup();
          reject(new Error(`Timed out waiting for ${method}`));
        }, timeoutMs);
        const listener = (params) => {
          cleanup();
          resolve(params);
        };
        const cleanup = () => {
          clearTimeout(timer);
          const listeners = events.get(method) || [];
          events.set(method, listeners.filter((item) => item !== listener));
        };
        events.set(method, [...(events.get(method) || []), listener]);
      });
    },
    async close() {
      if (onClose) {
        await onClose();
      }
      if (socket.readyState === WebSocket.CLOSED) return;
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 1000);
        socket.addEventListener('close', () => {
          clearTimeout(timer);
          resolve();
        }, { once: true });
        try {
          socket.close();
        } catch {
          clearTimeout(timer);
          resolve();
        }
      });
    },
  };
}

async function openPage(chromeEndpoint, url) {
  const endpoint = new URL(chromeEndpoint);
  const response = await fetch(`http://${endpoint.host}/json/new?${encodeURIComponent(url)}`, {
    method: 'PUT',
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw new Error(`Chrome target creation failed: ${response.status} ${response.statusText}\n${body}`);
  }
  const target = await response.json();
  if (!target.webSocketDebuggerUrl) {
    throw new Error(`Chrome target creation did not return webSocketDebuggerUrl: ${JSON.stringify(target)}`);
  }
  const client = createCdpClient(target.webSocketDebuggerUrl, async () => {
    const closeResponse = await fetch(`http://${endpoint.host}/json/close/${target.id}`, {
      signal: AbortSignal.timeout(5000),
    });
    if (!closeResponse.ok) {
      const body = await closeResponse.text().catch(() => '');
      throw new Error(`Chrome target close failed: ${closeResponse.status} ${closeResponse.statusText}\n${body}`);
    }
  });
  try {
    await withTimeout(client.send('Page.enable'), 5000, 'Page.enable');
    await withTimeout(client.send('Runtime.enable'), 5000, 'Runtime.enable');
    await withTimeout(client.send('Page.navigate', { url }), 5000, 'Page.navigate');
    await waitForPageReady(client, url);
    return client;
  } catch (error) {
    await client.close().catch(() => {});
    throw error;
  }
}

async function navigatePage(page, url) {
  await withTimeout(page.send('Page.navigate', { url }), 5000, 'Page.navigate');
  await waitForPageReady(page, url);
}

async function waitForPageReady(page, url) {
  const expectedHref = new URL(url).href;
  let lastSnapshot = null;
  const ready = withTimeout((async () => {
    for (;;) {
      try {
        const result = await page.send('Runtime.evaluate', {
          expression: String.raw`
            (() => ({
              href: location.href,
              readyState: document.readyState,
              hasBody: Boolean(document.body),
            }))()
          `,
          returnByValue: true,
        });
        lastSnapshot = result.result?.value || {};
        if (
          lastSnapshot.href === expectedHref &&
          lastSnapshot.hasBody === true &&
          (lastSnapshot.readyState === 'interactive' || lastSnapshot.readyState === 'complete')
        ) {
          return lastSnapshot;
        }
      } catch (error) {
        lastSnapshot = { error: error?.message || String(error) };
      }
      await delay(80);
    }
  })(), 15000, `page ready for ${expectedHref}`);

  try {
    return await ready;
  } catch (error) {
    throw new Error(`${error.message}. Last page snapshot: ${JSON.stringify(lastSnapshot)}`);
  }
}

async function setPageViewport(page, { width, height, mobile = false }) {
  await withTimeout(page.send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    mobile,
    deviceScaleFactor: 1,
    screenWidth: width,
    screenHeight: height,
  }), 5000, 'Emulation.setDeviceMetricsOverride');
}

async function evaluateGraphSmoke(page) {
  const expression = String.raw`
    (async () => {
      const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
      const settle = async () => {
        for (let index = 0; index < 6; index += 1) await frame();
      };
      await Promise.all([
        customElements.whenDefined('graph-explorer-shell'),
        customElements.whenDefined('node-canvas'),
        customElements.whenDefined('graph-node'),
      ]);
      await settle();

      const canvas = document.querySelector('cascade-graph-panel node-canvas');
      if (!canvas) return { error: 'missing node-canvas' };
      await settle();

      const nodes = [...canvas.querySelectorAll('graph-node')];
      const isVisibleBox = (el) => {
        if (!el) return false;
        const style = getComputedStyle(el);
        const rect = el.getBoundingClientRect();
        return style.display !== 'none'
          && style.visibility !== 'hidden'
          && Number.parseFloat(style.opacity || '1') > 0
          && rect.width > 1
          && rect.height > 1;
      };
      const readBox = (el) => {
        if (!el) return null;
        const rect = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        return {
          width: rect.width,
          height: rect.height,
          display: style.display,
          visibility: style.visibility,
          opacity: style.opacity,
          color: style.color,
          backgroundColor: style.backgroundColor,
          fontSize: style.fontSize,
          padding: style.padding,
          visible: isVisibleBox(el),
        };
      };
      const readSvgBox = (el) => {
        if (!el) return null;
        const rect = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        return {
          width: rect.width,
          height: rect.height,
          display: style.display,
          visibility: style.visibility,
          fill: style.fill,
          stroke: style.stroke,
          strokeWidth: style.strokeWidth,
          color: style.color,
          visible: isVisibleBox(el),
        };
      };
      const readNode = (node) => {
        const rect = node.getBoundingClientRect();
        const style = getComputedStyle(node);
        const labelEl = node.querySelector('.sn-node-label');
        const iconEl = node.querySelector('.sn-node-icon, .sn-node-shape-icon');
        const mediaEl = node.querySelector('.sn-node-media-img');
        const bodyEl = node.querySelector('.sn-node-body');
        const svgEl = node.querySelector('.sn-shape-svg, svg');
        const svgPathEl = node.querySelector('.sn-shape-svg path, svg path');
        const label = labelEl?.textContent?.trim() || '';
        const visibleLabel = Boolean(label && isVisibleBox(labelEl));
        const visibleIcon = isVisibleBox(iconEl);
        const visibleMedia = isVisibleBox(mediaEl);
        const visibleBody = isVisibleBox(bodyEl);
        const visibleSvg = isVisibleBox(svgEl) || isVisibleBox(svgPathEl);
        const visibleBodyText = visibleBody ? bodyEl.textContent.trim() : '';
        return {
          id: node._nodeData?.id || node.id || node.getAttribute('node-id') || '',
          label,
          shape: node.getAttribute('node-shape') || '',
          width: rect.width,
          height: rect.height,
          layoutWidth: node.offsetWidth,
          layoutHeight: node.offsetHeight,
          display: style.display,
          visibility: style.visibility,
          visibleLabel,
          visibleIcon,
          visibleMedia,
          visibleBody,
          visibleSvg,
          visibleBodyText,
          hasVisibleContent: visibleLabel || visibleIcon || visibleMedia || visibleSvg || visibleBodyText.length > 0,
          shapeStroke: style.getPropertyValue('--sn-shape-stroke').trim(),
          shapeStrokeWidth: style.getPropertyValue('--sn-shape-stroke-width').trim(),
          nodeIconSize: style.getPropertyValue('--sn-node-icon-size').trim(),
          circleIconSize: style.getPropertyValue('--sn-node-circle-icon-size').trim(),
          circleMediaSize: style.getPropertyValue('--sn-node-circle-media-size').trim(),
          commentPadding: style.getPropertyValue('--sn-node-comment-body-padding').trim(),
          labelBox: readBox(labelEl),
          iconBox: readBox(iconEl),
          mediaBox: readBox(mediaEl),
          bodyBox: readBox(bodyEl),
          svgBox: readSvgBox(svgEl),
          svgPathBox: readSvgBox(svgPathEl),
        };
      };

      const routeSnapshot = async (style) => {
        canvas.setPathStyle(style);
        canvas.refreshConnections?.();
        await settle();
        const effectiveStyle = canvas.getPathStyle?.() || '';
        const paths = [...canvas.querySelectorAll('[data-conn-id]')]
          .map((path) => ({
            id: path.getAttribute('data-conn-id') || '',
            d: path.getAttribute('d') || '',
            stroke: getComputedStyle(path).stroke,
            strokeWidth: getComputedStyle(path).strokeWidth,
          }))
          .filter((path) => path.d);
        const dots = [...canvas.querySelectorAll('[data-conn-dot]')]
          .map((dot) => ({
            cx: Number.parseFloat(dot.getAttribute('cx') || 'NaN'),
            cy: Number.parseFloat(dot.getAttribute('cy') || 'NaN'),
            r: Number.parseFloat(dot.getAttribute('r') || 'NaN'),
          }));
        return { requestedStyle: style, effectiveStyle, paths, dots };
      };

      const routing = {
        pcb: await routeSnapshot('pcb'),
        bezier: await routeSnapshot('bezier'),
        straight: await routeSnapshot('straight'),
      };

      const preCompact = routing.straight;
      canvas.setCompactMode(true);
      canvas.refreshConnections?.();
      await settle();
      const compact = {
        effectiveStyle: canvas.getPathStyle?.() || '',
        hiddenBodies: [...canvas.querySelectorAll('graph-node:not([node-type="subgraph"]) .sn-node-body')]
          .filter((body) => getComputedStyle(body).display === 'none').length,
        paths: [...canvas.querySelectorAll('[data-conn-id]')]
          .map((path) => ({ id: path.getAttribute('data-conn-id') || '', d: path.getAttribute('d') || '' }))
          .filter((path) => path.d),
        dots: [...canvas.querySelectorAll('[data-conn-dot]')]
          .map((dot) => ({
            cx: Number.parseFloat(dot.getAttribute('cx') || 'NaN'),
            cy: Number.parseFloat(dot.getAttribute('cy') || 'NaN'),
            r: Number.parseFloat(dot.getAttribute('r') || 'NaN'),
          })),
      };
      canvas.setCompactMode(false);

      canvas.setPathStyle('pcb');
      const directPair = ['smoke-direct-source', 'smoke-direct-target'];
      let directConnection = null;
      try {
        const [{ Node, Connection, Input, Output, Socket }] = await Promise.all([
          import('/core/index.js'),
        ]);
        const editor = canvas._editor;
        const socket = new Socket('smoke-direct', { color: 'var(--sn-accent)' });
        const source = new Node('Direct', {
          id: directPair[0],
          shape: 'pill',
          icon: 'east',
        });
        const target = new Node('Direct', {
          id: directPair[1],
          shape: 'pill',
          icon: 'west',
        });
        source.addOutput('next', new Output(socket, 'next'));
        target.addInput('in', new Input(socket, 'in'));
        if (!editor.getNode(source.id)) editor.addNode(source);
        if (!editor.getNode(target.id)) editor.addNode(target);
        directConnection = new Connection(source, 'next', target, 'in');
        editor.addConnection(directConnection);
        await settle();

        const sourceEl = canvas._nodeViews?.get?.(source.id);
        const targetEl = canvas._nodeViews?.get?.(target.id);
        if (sourceEl && targetEl) {
          const sourceW = sourceEl.offsetWidth || sourceEl._cachedW || 160;
          const sourceY = 2400;
          canvas.setNodePosition(source.id, 120, sourceY);
          canvas.setNodePosition(target.id, 120 + sourceW + 16, sourceY);
          await settle();

          const sourceSocket = sourceEl.querySelector('.outputs port-item .sn-socket, .outputs .sn-socket');
          const targetSocket = targetEl.querySelector('.inputs port-item .sn-socket, .inputs .sn-socket');
          const sourceRect = sourceEl.getBoundingClientRect();
          const targetRect = targetEl.getBoundingClientRect();
          const sourceSocketRect = sourceSocket?.getBoundingClientRect?.();
          const targetSocketRect = targetSocket?.getBoundingClientRect?.();
          if (sourceSocketRect && targetSocketRect) {
            const sourceSocketY = sourceSocketRect.top - sourceRect.top + sourceSocketRect.height / 2;
            const targetSocketY = targetSocketRect.top - targetRect.top + targetSocketRect.height / 2;
            canvas.setNodePosition(
              target.id,
              120 + sourceW + 16,
              sourceY + sourceSocketY - targetSocketY
            );
          }
        }
        canvas._connRenderer?.refreshAll?.();
        canvas.refreshConnections?.();
        await settle();
      } catch (error) {
        directConnection = { id: '', error: error?.message || String(error) };
      }
      const directPath = [...canvas.querySelectorAll('[data-conn-id]')]
        .map((path) => ({ id: path.getAttribute('data-conn-id') || '', d: path.getAttribute('d') || '' }))
        .find((path) => path.id === directConnection?.id);

      return {
        nodeCount: nodes.length,
        nodes: nodes.map(readNode),
        routing,
        preCompact,
        compact,
        directPcb: {
          pathStyle: canvas.getPathStyle?.() || '',
          pair: directPair,
          error: directConnection?.error || '',
          path: directPath || null,
        },
      };
    })()
  `;

  const result = await withTimeout(page.send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
  }), 15000, 'graph smoke Runtime.evaluate');
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.text || 'Graph smoke evaluation failed');
  }
  return result.result.value;
}

async function evaluateCascadeThemeSmoke(page) {
  const expression = String.raw`
    (async () => {
      const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
      const settle = async () => {
        for (let index = 0; index < 8; index += 1) await frame();
      };
      const { applyCascadeTheme } = await import('/themes/cascade-theme.js');
      await Promise.all([
        customElements.whenDefined('sn-button'),
        customElements.whenDefined('project-tabs'),
        customElements.whenDefined('graph-explorer-shell'),
        customElements.whenDefined('sn-data-table'),
        customElements.whenDefined('sn-empty-state'),
        customElements.whenDefined('sn-event-feed'),
        customElements.whenDefined('source-viewer'),
        customElements.whenDefined('sn-status-ribbon'),
      ]);
      await settle();

      const read = (selector) => {
        const el = document.querySelector(selector);
        if (!el) return null;
        const rect = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        return {
          selector,
          width: rect.width,
          height: rect.height,
          color: style.color,
          backgroundColor: style.backgroundColor,
          borderColor: style.borderColor,
          borderTopWidth: style.borderTopWidth,
          borderLeftWidth: style.borderLeftWidth,
          fontSize: style.fontSize,
          padding: style.padding,
          gap: style.gap,
        };
      };

      const ensureStatus = () => {
        let status = document.querySelector('sn-status-ribbon');
        if (status) return status;
        status = document.createElement('sn-status-ribbon');
        status.setAttribute('visible', '');
        status.textContent = 'Status';
        document.body.append(status);
        return status;
      };
      ensureStatus();
      const ensureThemeFixture = () => {
        let fixture = document.querySelector('#theme-smoke-fixture');
        if (!fixture) {
          fixture = document.createElement('div');
          fixture.id = 'theme-smoke-fixture';
          fixture.style.cssText = 'position:fixed;left:0;bottom:0;z-index:-1;inline-size:720px;block-size:auto;opacity:0.01;pointer-events:none;';
          fixture.innerHTML = [
            '<sn-button variant="primary">primary</sn-button>',
            '<sn-button>default</sn-button>',
            '<project-tabs></project-tabs>',
            '<graph-explorer-shell>',
            '<button class="graph-explorer-btn" type="button"><span class="material-symbols-outlined">hub</span>Graph</button>',
            '<div class="graph-explorer-stats"><span>9 nodes</span><span>8 links</span></div>',
            '</graph-explorer-shell>',
            '<sn-data-table><div class="sn-data-table"><div class="sn-data-table-scroll"><table><thead><tr><th>State</th></tr></thead><tbody><tr><td><span class="sn-data-table-cell"><span class="sn-data-table-text">ready</span></span></td></tr></tbody></table></div></div></sn-data-table>',
            '<sn-empty-state><span class="material-symbols-outlined">inbox</span><span>No host data</span></sn-empty-state>',
            '<sn-event-feed><div class="sn-event-feed"><div class="sn-event-feed-header"><span>Events</span><span>3</span></div><div class="sn-event-feed-body-list"><sn-event-feed-item><div class="sn-event-feed-item"><div class="sn-event-feed-item-header"><span class="sn-event-feed-arrow">&gt;</span><span class="sn-event-feed-tool">tool</span><span class="sn-event-feed-time">now</span></div><div class="sn-event-feed-body">payload</div></div></sn-event-feed-item></div></div></sn-event-feed>',
            '<source-viewer><div class="sv-header"><span class="sv-filename">demo.js</span><span class="sv-stats">12 lines</span><button class="sv-action" type="button"><span class="material-symbols-outlined">code</span>Raw</button></div></source-viewer>',
            '<sn-status-ribbon visible><div class="fr-inner"><span class="fr-icon">sync</span><span class="fr-text">Status</span><span class="fr-dots"></span></div></sn-status-ribbon>',
          ].join('');
          document.body.append(fixture);
        }
        const tabs = fixture.querySelector('project-tabs');
        tabs?.setTabs?.([
          { id: 'home', name: 'Home', icon: 'home' },
          { id: 'graph', name: 'Graph', icon: 'hub' },
          { id: 'chat', name: 'Chat', icon: 'forum' },
          { id: 'theme', name: 'Theme', icon: 'palette' },
          { id: 'responsive', name: 'Responsive', icon: 'view_quilt' },
          { id: 'docs', name: 'Docs', icon: 'description' },
        ], 'graph');
        return fixture;
      };
      ensureThemeFixture();

      const snapshot = async (state) => {
        applyCascadeTheme(document.documentElement, state, { notify: false });
        await settle();
        const tabItems = [...document.querySelectorAll('project-tab-item')]
          .slice(0, 6)
          .map((tab) => ({
            accent: getComputedStyle(tab).getPropertyValue('--tab-accent').trim(),
            borderColor: getComputedStyle(tab).borderColor,
            iconColor: getComputedStyle(tab.querySelector('.material-symbols-outlined')).color,
          }));
        return {
          root: {
            typeScale: getComputedStyle(document.documentElement).getPropertyValue('--sn-theme-type-scale').trim(),
            headingScale: getComputedStyle(document.documentElement).getPropertyValue('--sn-theme-heading-scale').trim(),
            density: getComputedStyle(document.documentElement).getPropertyValue('--sn-theme-density').trim(),
            outline: getComputedStyle(document.documentElement).getPropertyValue('--sn-theme-outline-strength').trim(),
            primaryBg: getComputedStyle(document.documentElement).getPropertyValue('--sn-button-primary-bg').trim(),
            primaryColor: getComputedStyle(document.documentElement).getPropertyValue('--sn-button-primary-color').trim(),
          },
          primaryButton: read('sn-button[variant="primary"]'),
          defaultButton: read('sn-button:not([variant])'),
          graphButton: read('graph-explorer-shell .graph-explorer-btn'),
          graphIcon: read('graph-explorer-shell .graph-explorer-btn .material-symbols-outlined'),
          graphStats: read('graph-explorer-shell .graph-explorer-stats'),
          tab: read('project-tab-item'),
          tabIcon: read('project-tab-item .material-symbols-outlined'),
          dataHeader: read('sn-data-table th'),
          dataCell: read('sn-data-table td'),
          emptyIcon: read('sn-empty-state .material-symbols-outlined'),
          eventFeed: read('sn-event-feed'),
          eventItem: read('sn-event-feed-item'),
          sourceHeader: read('source-viewer .sv-header'),
          statusRibbon: read('sn-status-ribbon .fr-inner'),
          statusIcon: read('sn-status-ribbon .fr-icon'),
          tabItems,
        };
      };

      return {
        base: await snapshot({
          mode: 'dark',
          brightness: 0,
          contrast: 58,
          chroma: 89,
          hue: 218,
          outline: 38,
          type: 100,
          heading: 100,
          density: 100,
        }),
        scaled: await snapshot({
          mode: 'dark',
          brightness: 0,
          contrast: 76,
          chroma: 100,
          hue: 218,
          outline: 72,
          type: 118,
          heading: 124,
          density: 116,
        }),
      };
    })()
  `;

  const result = await withTimeout(page.send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
  }), 15000, 'cascade theme smoke Runtime.evaluate');
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.text || 'Cascade theme smoke evaluation failed');
  }
  return result.result.value;
}

async function evaluateDesignProtocolThemeSmoke(page) {
  const expression = String.raw`
    (async () => {
      const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
      const settle = async () => {
        for (let index = 0; index < 8; index += 1) await frame();
      };
      const [
        { applyCascadeTheme, resolveCascadeThemeRecipe },
        { deriveDesignConstraints, validateThemePatch },
      ] = await Promise.all([
        import('/themes/cascade-theme.js'),
        import('/rules/design-policy.js'),
      ]);
      await Promise.all([
        customElements.whenDefined('sn-button'),
        customElements.whenDefined('chat-composer'),
        customElements.whenDefined('graph-explorer-shell'),
        customElements.whenDefined('sn-data-table'),
        customElements.whenDefined('source-viewer'),
      ]);

      let fixture = document.querySelector('#design-protocol-theme-smoke');
      if (!fixture) {
        fixture = document.createElement('section');
        fixture.id = 'design-protocol-theme-smoke';
        fixture.style.cssText = [
          'position:fixed',
          'inset:auto auto 0 0',
          'z-index:-1',
          'inline-size:760px',
          'padding:16px',
          'display:grid',
          'grid-template-columns:repeat(2, minmax(0, 1fr))',
          'gap:12px',
          'opacity:0.01',
          'pointer-events:none',
          'background:var(--sn-sys-surface-panel)',
          'color:var(--sn-sys-on-surface)',
        ].join(';');
        fixture.innerHTML = [
          '<sn-button variant="primary">Run</sn-button>',
          '<chat-composer></chat-composer>',
          '<graph-explorer-shell><button class="graph-explorer-btn" type="button"><span class="material-symbols-outlined">hub</span><span>Graph</span></button></graph-explorer-shell>',
          '<sn-data-table><div class="sn-data-table"><table><tbody><tr><td><span class="sn-data-table-cell"><span class="sn-data-table-text">Ready</span></span></td></tr></tbody></table></div></sn-data-table>',
          '<source-viewer><div class="sv-header"><span class="sv-filename">workspace.js</span><button class="sv-action" type="button">Open</button></div></source-viewer>',
        ].join('');
        document.body.append(fixture);
      }

      const read = (selector) => {
        const el = fixture.querySelector(selector);
        if (!el) return null;
        const rect = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        return {
          selector,
          width: rect.width,
          height: rect.height,
          color: style.color,
          backgroundColor: style.backgroundColor,
          borderColor: style.borderColor,
          fontSize: style.fontSize,
          padding: style.padding,
        };
      };

      const snapshot = async ({ recipe, register, componentFamilies, params = {}, relations = {} }) => {
        const resolved = resolveCascadeThemeRecipe({ recipe, params, relations });
        const constraints = deriveDesignConstraints({
          design: { register, componentFamilies },
          theme: { recipe, params: resolved.params },
        }, {});
        const validation = validateThemePatch({
          recipe,
          relations: resolved.relations,
          params: resolved.params,
        }, constraints);
        const theme = applyCascadeTheme(fixture, {
          recipe,
          params,
          relations,
        }, { notify: false });
        await settle();
        return {
          recipe,
          validationStatus: validation.status,
          blockedCount: validation.violations.filter((item) => item.status === 'blocked').length,
          warningCount: validation.violations.filter((item) => item.status === 'warn').length,
          state: theme.state,
          resolved: resolved.params,
          root: {
            hue: getComputedStyle(fixture).getPropertyValue('--sn-theme-hue').trim(),
            density: getComputedStyle(fixture).getPropertyValue('--sn-theme-density').trim(),
            typeScale: getComputedStyle(fixture).getPropertyValue('--sn-theme-type-scale').trim(),
            outline: getComputedStyle(fixture).getPropertyValue('--sn-theme-outline-strength').trim(),
            panel: getComputedStyle(fixture).getPropertyValue('--sn-sys-surface-panel').trim(),
          },
          primaryButton: read('sn-button[variant="primary"]'),
          composer: read('chat-composer'),
          graphButton: read('graph-explorer-shell .graph-explorer-btn'),
          dataCell: read('sn-data-table td'),
          sourceHeader: read('source-viewer .sv-header'),
        };
      };

      return {
        invalidMode: validateThemePatch({ params: { mode: 'system' } }),
        agent: await snapshot({
          recipe: 'agent-console',
          register: 'agent-workspace',
          componentFamilies: ['chat', 'table', 'graph'],
          params: { contrast: 78, outline: 60 },
        }),
        editor: await snapshot({
          recipe: 'editor-pro',
          register: 'editor',
          componentFamilies: ['code-editor', 'chat'],
          params: { contrast: 74, hue: 230 },
        }),
        presentation: await snapshot({
          recipe: 'presentation-clean',
          register: 'presentation',
          componentFamilies: ['table'],
          params: { contrast: 62, density: 104, type: 116, heading: 126, radius: 24 },
        }),
      };
    })()
  `;

  const result = await withTimeout(page.send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
  }), 15000, 'design protocol theme smoke Runtime.evaluate');
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.text || 'Design protocol theme smoke evaluation failed');
  }
  return result.result.value;
}

async function evaluateFlowScrollDragSmoke(page) {
  const expression = String.raw`
    (async () => {
      await customElements.whenDefined('node-canvas');
      await customElements.whenDefined('graph-node');
      const [{ NodeEditor, Node }] = await Promise.all([
        import('/core/index.js')
      ]);

      const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
      const settle = async () => {
        for (let index = 0; index < 6; index += 1) await frame();
      };
      const pointer = (type, x, y) => new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        pointerId: 17,
        pointerType: 'mouse',
        button: 0,
        buttons: type === 'pointerup' ? 0 : 1,
        clientX: x,
        clientY: y,
        pageX: x,
        pageY: y,
      });
      const drag = async (target, fromY, toY) => {
        target.dispatchEvent(pointer('pointerdown', 120, fromY));
        window.dispatchEvent(pointer('pointermove', 120, toY));
        await settle();
        window.dispatchEvent(pointer('pointerup', 120, toY));
        await settle();
      };
      const read = (canvas) => {
        const content = canvas.querySelector('.content');
        const container = canvas.querySelector('.canvas-container');
        return {
          panX: canvas.$.panX,
          panY: canvas.$.panY,
          scrollTop: canvas.scrollTop,
          scrollLeft: canvas.scrollLeft,
          contentTop: content.getBoundingClientRect().top - container.getBoundingClientRect().top,
          transform: content.style.transform,
          willChange: getComputedStyle(content).willChange,
        };
      };

      const canvas = document.createElement('node-canvas');
      canvas.style.cssText = [
        'display:block',
        'position:fixed',
        'left:20px',
        'top:20px',
        'width:320px',
        'height:180px',
        'z-index:1'
      ].join(';');
      document.body.append(canvas);
      const editor = new NodeEditor();
      for (let index = 0; index < 6; index += 1) {
        editor.addNode(new Node('Scroll Node ' + index, {
          id: 'flow-scroll-node-' + index,
          type: 'panel',
          icon: 'hub'
        }));
      }
      canvas.setEditor(editor);
      canvas.setViewportLocked(false);
      canvas.setPanels(false);
      canvas.$.panX = 0;
      canvas.$.panY = 0;
      canvas.$.zoom = 1;
      canvas.setFlowLayout({
        direction: 'vertical',
        gap: 80,
        padding: { top: 0, right: 16, bottom: 360, left: 16 },
        align: 'stretch',
        scroll: true,
      });
      await settle();

      const target = canvas.querySelector('.canvas-container');
      const initial = read(canvas);
      await drag(target, 150, 90);
      const afterFirst = read(canvas);
      await drag(target, 150, 140);
      const afterSecond = read(canvas);
      canvas.remove();
      return { initial, afterFirst, afterSecond };
    })()
  `;

  const result = await withTimeout(page.send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
  }), 15000, 'flow-scroll drag Runtime.evaluate');
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.text || 'Flow-scroll drag evaluation failed');
  }
  return result.result.value;
}

async function evaluateShowVisualSettlementSmoke(page) {
  const expression = String.raw`
    (async () => {
      const { waitForShowVisualSettlement } = await import('/__robla/player/visual/readiness.js');
      const warnings = [];
      const errors = [];
      const originalWarn = console.warn.bind(console);
      const onError = (event) => errors.push(event.error?.stack || event.message || String(event));
      const onRejection = (event) => errors.push(event.reason?.stack || String(event.reason));
      console.warn = (...args) => {
        warnings.push(args.map(String).join(' '));
        originalWarn(...args);
      };
      addEventListener('error', onError);
      addEventListener('unhandledrejection', onRejection);

      const scroller = document.createElement('div');
      scroller.style.cssText = [
        'position:fixed',
        'left:20px',
        'top:20px',
        'width:320px',
        'height:180px',
        'overflow:auto',
        'scroll-behavior:smooth',
        'z-index:2147480000'
      ].join(';');
      const content = document.createElement('div');
      content.style.cssText = 'position:relative;height:1400px;width:100%';
      const target = document.createElement('button');
      target.textContent = 'Visual settlement target';
      target.style.cssText = 'position:absolute;left:20px;top:1040px;width:220px;height:44px';
      content.append(target);
      scroller.append(content);
      document.body.append(scroller);

      const records = [];
      let sampling = true;
      let scrollEndAtMs = null;
      let sample = (timestamp) => {
        const rect = target.getBoundingClientRect();
        records.push({ timestamp, scrollTop: scroller.scrollTop, targetTop: rect.top });
        if (sampling) requestAnimationFrame(sample);
      };
      scroller.addEventListener('scrollend', (event) => {
        scrollEndAtMs = event.timeStamp;
      }, { once: true });
      requestAnimationFrame(sample);

      let receipt;
      try {
        receipt = await waitForShowVisualSettlement(target, {
          document,
          inactivityMs: 5000,
          start: () => target.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'smooth' }),
        });
        const resolvedRecordIndex = records.length;
        for (let index = 0; index < 6; index += 1) {
          await new Promise((resolve) => requestAnimationFrame(resolve));
        }
        sampling = false;
        const terminal = records[resolvedRecordIndex - 1];
        const afterResolution = records.slice(resolvedRecordIndex);
        return {
          receipt,
          scrollEndAtMs,
          resolvedRecordIndex,
          recordCount: records.length,
          terminal,
          afterResolution,
          preResolutionMovingFrames: records.slice(1, resolvedRecordIndex).filter((record, index) => {
            const before = records[index];
            return Math.abs(record.scrollTop - before.scrollTop) > 0.1
              || Math.abs(record.targetTop - before.targetTop) > 0.1;
          }).length,
          warnings,
          errors,
        };
      } finally {
        sampling = false;
        scroller.remove();
        console.warn = originalWarn;
        removeEventListener('error', onError);
        removeEventListener('unhandledrejection', onRejection);
      }
    })()
  `;

  const result = await withTimeout(page.send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
  }), 15000, 'show visual settlement Runtime.evaluate');
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.text || 'Show visual settlement evaluation failed');
  }
  return result.result.value;
}

async function evaluateNodeCanvasMultiFocusSmoke(page) {
  const expression = String.raw`
    (async () => {
      await customElements.whenDefined('node-canvas');
      await customElements.whenDefined('graph-node');
      const [{ NodeEditor, Node, Connection, Input, Output, Socket }] = await Promise.all([
        import('/core/index.js')
      ]);

      const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
      const settle = async () => {
        for (let index = 0; index < 8; index += 1) await frame();
      };

      const canvas = document.createElement('node-canvas');
      canvas.style.cssText = [
        'display:block',
        'position:fixed',
        'left:20px',
        'top:20px',
        'width:640px',
        'height:360px',
        'z-index:1'
      ].join(';');
      document.body.append(canvas);

      const signal = new Socket('signal');
      const editor = new NodeEditor();
      const nodes = [
        new Node('Hero', { id: 'hero', type: 'profile', icon: 'person' }),
        new Node('Biography', { id: 'bio', type: 'bio', icon: 'article' }),
        new Node('Agent Portal', { id: 'agent-portal', type: 'project', icon: 'work' }),
        new Node('Far Archive', { id: 'far-archive', type: 'archive', icon: 'folder' })
      ];
      for (const node of nodes) {
        node.addInput('in', new Input(signal, 'in'));
        node.addOutput('out', new Output(signal, 'out'));
        editor.addNode(node);
      }
      editor.addConnection(new Connection(nodes[0], 'out', nodes[1], 'in'));
      editor.addConnection(new Connection(nodes[0], 'out', nodes[2], 'in'));
      editor.addConnection(new Connection(nodes[2], 'out', nodes[3], 'in'));

      canvas.setEditor(editor);
      canvas.setPanels(false);
      canvas.setReadonly(true);
      canvas.setNodePosition('hero', 0, 0);
      canvas.setNodePosition('bio', 380, 0);
      canvas.setNodePosition('agent-portal', 0, 260);
      canvas.setNodePosition('far-archive', 1800, 900);
      await settle();

      const beforeFocus = ['hero', 'bio', 'agent-portal'].map((id) => {
        const el = canvas.querySelector('graph-node[node-id="' + id + '"]');
        return el ? {
          id,
          offsetWidth: el.offsetWidth,
          offsetHeight: el.offsetHeight,
          cachedWidth: el._cachedW,
          cachedHeight: el._cachedH,
          lod: el.getAttribute('data-lod')
        } : null;
      });

      const ok = canvas.flyToNodes(['hero', 'bio', 'agent-portal'], {
        padding: 36,
        maxZoom: 1,
        select: 'hero'
      });
      for (let index = 0; index < 120 && canvas.hasAttribute('data-viewport-animating'); index += 1) {
        await frame();
      }
      await settle();

      const canvasRect = canvas.querySelector('.canvas-container').getBoundingClientRect();
      const readNode = (id) => {
        const el = canvas.querySelector('graph-node[node-id="' + id + '"]');
        const rect = el?.getBoundingClientRect();
        return rect ? {
          id,
          left: rect.left - canvasRect.left,
          top: rect.top - canvasRect.top,
          right: rect.right - canvasRect.left,
          bottom: rect.bottom - canvasRect.top,
          selected: el.hasAttribute('data-selected'),
          offsetWidth: el.offsetWidth,
          offsetHeight: el.offsetHeight,
          cachedWidth: el._cachedW,
          cachedHeight: el._cachedH
        } : null;
      };
      const focused = ['hero', 'bio', 'agent-portal'].map(readNode);
      const far = readNode('far-archive');
      const allFocusedVisible = focused.every((rect) => rect
        && rect.left >= -2
        && rect.top >= -2
        && rect.right <= canvasRect.width + 2
        && rect.bottom <= canvasRect.height + 2);

      canvas.remove();
      return {
        ok,
        zoom: canvas.$.zoom,
        panX: canvas.$.panX,
        panY: canvas.$.panY,
        canvas: { width: canvasRect.width, height: canvasRect.height },
        beforeFocus,
        focused,
        far,
        allFocusedVisible
      };
    })()
  `;

  const result = await withTimeout(page.send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
  }), 15000, 'node-canvas multi-node focus Runtime.evaluate');
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.text || 'Node-canvas multi-node focus evaluation failed');
  }
  return result.result.value;
}

async function evaluateCanvasGraphGravityVisualSmoke(page) {
  const expression = String.raw`
    (async () => {
      await customElements.whenDefined('canvas-graph');
      const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const fixture = document.createElement('section');
      fixture.id = 'canvas-graph-gravity-visual-fixture';
      fixture.style.cssText = [
        'position:fixed',
        'left:0',
        'top:0',
        'width:760px',
        'height:460px',
        'z-index:20',
        'background:var(--sn-sys-surface)',
      ].join(';');
      const graph = document.createElement('canvas-graph');
      graph.style.cssText = 'display:block;width:760px;height:460px;';
      fixture.append(graph);
      document.body.append(fixture);

      const groups = [
        { id: 'alpha', label: 'Alpha', cx: -230, cy: -80, type: 'data' },
        { id: 'beta', label: 'Beta', cx: 210, cy: -60, type: 'action' },
        { id: 'gamma', label: 'Gamma', cx: 0, cy: 210, type: 'docs' },
      ];
      const nodes = [];
      const edges = [];
      const snapshot = { positions: {}, viewport: { panX: 380, panY: 230, zoom: 0.8 } };
      for (const group of groups) {
        const nodeIds = [];
        for (let index = 0; index < 7; index += 1) {
          const angle = (Math.PI * 2 * index) / 7;
          const id = group.id + '-' + index;
          nodeIds.push(id);
          nodes.push({
            id,
            label: group.label + ' ' + index,
            type: group.type,
            group: group.id,
          });
          snapshot.positions[id] = {
            x: group.cx + Math.cos(angle) * (42 + index * 2),
            y: group.cy + Math.sin(angle) * (42 + index * 2),
          };
          if (index > 0) edges.push({ from: group.id + '-0', to: id });
          edges.push({ from: id, to: group.id + '-' + ((index + 1) % 7) });
        }
        group.nodeIds = nodeIds;
      }
      edges.push(
        { from: 'alpha-0', to: 'beta-0' },
        { from: 'beta-1', to: 'gamma-1' },
        { from: 'gamma-2', to: 'alpha-2' }
      );

      graph.setLayoutSnapshot(snapshot);
      graph.setGraphModel({
        nodes,
        edges,
        groups: groups.map(({ id, label, nodeIds }) => ({ id, label, nodeIds })),
      });
      graph.fitView?.({ animate: false, padding: 72 });
      for (let index = 0; index < 8; index += 1) await frame();
      await wait(1800);
      for (let index = 0; index < 4; index += 1) await frame();

      const positions = {};
      for (const [id, pos] of graph.nodePositions.entries()) {
        positions[id] = { x: pos.x, y: pos.y };
      }
      const centers = {};
      const within = {};
      for (const group of groups) {
        const pts = group.nodeIds.map((id) => positions[id]).filter(Boolean);
        const cx = pts.reduce((sum, pos) => sum + pos.x, 0) / pts.length;
        const cy = pts.reduce((sum, pos) => sum + pos.y, 0) / pts.length;
        centers[group.id] = { x: cx, y: cy, count: pts.length };
        within[group.id] = pts.reduce((sum, pos) => {
          const dx = pos.x - cx;
          const dy = pos.y - cy;
          return sum + Math.sqrt(dx * dx + dy * dy);
        }, 0) / pts.length;
      }
      const centerIds = groups.map((group) => group.id);
      const between = [];
      for (let i = 0; i < centerIds.length; i += 1) {
        for (let j = i + 1; j < centerIds.length; j += 1) {
          const a = centers[centerIds[i]];
          const b = centers[centerIds[j]];
          const dx = a.x - b.x;
          const dy = a.y - b.y;
          between.push(Math.sqrt(dx * dx + dy * dy));
        }
      }
      const withinValues = Object.values(within);
      const meanWithin = withinValues.reduce((sum, value) => sum + value, 0) / withinValues.length;
      const minBetween = Math.min(...between);
      const forceGroups = graph.getVisibleForceGroups?.() || {};
      const options = graph.getWorkerOptions?.(null, forceGroups) || {};
      const canvas = graph.canvas;
      const context = canvas?.getContext?.('2d');
      let sampledPixels = 0;
      let nonBlankPixels = 0;
      if (context && canvas.width > 0 && canvas.height > 0) {
        const image = context.getImageData(0, 0, canvas.width, canvas.height).data;
        const step = Math.max(4, Math.floor(image.length / 4 / 1200) * 4);
        for (let offset = 0; offset < image.length; offset += step) {
          sampledPixels += 1;
          if (image[offset] > 12 || image[offset + 1] > 12 || image[offset + 2] > 12 || image[offset + 3] > 12) {
            nonBlankPixels += 1;
          }
        }
      }
      const result = {
        nodeCount: graph.nodes.length,
        positionCount: Object.keys(positions).length,
        tickCount: graph.tickCount,
        centers,
        within,
        meanWithin,
        minBetween,
        separationRatio: minBetween / Math.max(1, meanWithin),
        groupCount: Object.keys(forceGroups).length,
        groupDistance: options.groupDistance,
        groupStrength: options.groupStrength,
        nonBlankPixels,
        sampledPixels,
      };
      fixture.remove();
      return result;
    })()
  `;

  const result = await withTimeout(page.send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
  }), 25000, 'canvas-graph semantic force gravity visual Runtime.evaluate');
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.text || 'Canvas graph gravity visual evaluation failed');
  }
  return result.result.value;
}

async function evaluateComposerSmoke(page, width = 0) {
  const forcedWidth = Number.isFinite(width) && width > 0 ? width : 0;
  const expression = String.raw`
    (async () => {
      const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
      const settle = async () => {
        for (let index = 0; index < 6; index += 1) await frame();
      };
      for (let index = 0; index < 90 && !customElements.get('chat-composer'); index += 1) {
        await frame();
      }
      if (!customElements.get('chat-composer')) return { error: 'chat-composer not defined' };
      await settle();

      const chatLayoutNode = [...document.querySelectorAll('layout-node')]
        .find((node) => node.getAttribute('node-type') === 'panel' && (
          node.textContent.includes('Agent Chat') ||
          node.textContent.includes('Chats')
        ));
      if (chatLayoutNode?.hasAttribute('collapsed')) {
        chatLayoutNode.querySelector('.collapse-btn')?.click();
        await settle();
        await settle();
      }

      const composer = document.querySelector('chat-composer');
      if (!composer) return { error: 'missing chat-composer' };
      const forcedWidth = ${forcedWidth};
      if (forcedWidth) {
        const panel = composer.closest('cascade-chat-panel');
        panel?.toggleAttribute('data-chat-smoke', true);
        panel?.style.setProperty('--stage7-chat-smoke-width', forcedWidth + 'px');
        composer.style.inlineSize = forcedWidth + 'px';
        composer.style.maxInlineSize = forcedWidth + 'px';
        await settle();
      }
      const bodies = [...composer.querySelectorAll('.composer-body')];
      const body = bodies.find((el) => !el.hidden && getComputedStyle(el).display !== 'none');
      if (!body) return { error: 'missing visible composer body' };

      const readBox = (el) => {
        if (!el) return null;
        const rect = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        return {
          x: rect.x,
          y: rect.y,
          width: rect.width,
          height: rect.height,
          right: rect.right,
          bottom: rect.bottom,
          display: style.display,
          gridColumn: style.gridColumn,
          gridRow: style.gridRow,
          alignSelf: style.alignSelf,
          justifySelf: style.justifySelf,
          alignItems: style.alignItems,
          overflow: style.overflow,
          textOverflow: style.textOverflow,
          visibility: style.visibility,
          whiteSpace: style.whiteSpace,
        };
      };
      const inside = (parent, child) => {
        if (!parent || !child) return false;
        return child.x >= parent.x - 1
          && child.y >= parent.y - 1
          && child.right <= parent.right + 1
          && child.bottom <= parent.bottom + 1;
      };
      const isVisibleBox = (box) => Boolean(
        box &&
        box.display !== 'none' &&
        box.visibility !== 'hidden' &&
        box.width > 0 &&
        box.height > 0
      );

      const bodyBox = readBox(body);
      const textarea = body.querySelector('textarea');
      const actions = body.querySelector('.composer-actions');
      const send = body.querySelector('sn-button.btn-send');
      const readControls = () => [...body.querySelectorAll('.composer-actions button, .btn-mic, sn-button.btn-send')]
        .map((el) => {
          const box = readBox(el);
          return {
          tag: el.tagName.toLowerCase(),
          className: el.className,
          text: el.textContent.trim(),
          hidden: el.hidden || getComputedStyle(el).display === 'none',
          box,
          visible: isVisibleBox(box),
        };
        })
        .filter((control) => control.visible)
        .sort((a, b) => a.box.x - b.box.x || a.box.y - b.box.y);
      const chatPanel = composer.closest('cascade-chat-panel');
      chatPanel?._syncVoiceControls?.('idle');
      await settle();
      const initialControls = readControls();
      composer.setVoiceControls?.({
        input: { visible: false, state: 'idle', enabled: true },
        wakeListen: { visible: true, active: true, commandText: "O'key Agent" },
        response: { visible: true, enabled: true, speaking: false },
        command: { visible: true, enabled: true, active: true, text: 'Commands' },
        language: {
          visible: true,
          enabled: true,
          mode: 'ru',
          options: [
            { mode: 'ru', label: 'RU' },
            { mode: 'es', label: 'ES' },
            { mode: 'en', label: 'EN' },
          ],
        },
      });
      await settle();
      const controls = readControls();
      const languageOptions = [...(body.querySelectorAll('.btn-voice-language .voice-language-option') || [])]
        .map((el) => {
          const box = readBox(el);
          return {
            text: el.textContent.trim(),
            active: el.classList.contains('active'),
            visible: isVisibleBox(box),
          };
        });
      const readScroll = (el) => {
        if (!el) return null;
        return {
          ...readBox(el),
          clientWidth: el.clientWidth,
          scrollWidth: el.scrollWidth,
          clientHeight: el.clientHeight,
          scrollHeight: el.scrollHeight,
        };
      };
      const panel = composer.closest('cascade-chat-panel');
      const sidebar = panel?.querySelector('chat-sidebar-shell');
      const transcript = panel?.querySelector('chat-transcript');
      const messages = transcript?.querySelector('.chat-messages');
      const footer = composer.querySelector('.composer-footer');
      const contextBar = composer.querySelector('.chat-context-bar');
      const scrollButton = transcript?.querySelector('.scroll-bottom-btn');
      let scrollButtonState = null;
      if (transcript && messages && scrollButton) {
        transcript.scrollToBottom?.({ smooth: false });
        await settle();
        const atBottomState = transcript.getScrollState?.() || {};
        const atBottomBox = readBox(scrollButton);
        const atBottomVisible = scrollButton.classList.contains('visible') && isVisibleBox(atBottomBox);
        if (atBottomState.hasOverflow) {
          const distance = Math.max(180, Math.round(messages.clientHeight * 0.45));
          messages.scrollTop = Math.max(0, messages.scrollHeight - messages.clientHeight - distance);
          messages.dispatchEvent(new Event('scroll', { bubbles: true }));
          transcript.updateScrollBottomButton?.();
          await settle();
        }
        const scrolledState = transcript.getScrollState?.() || {};
        const scrolledBox = readBox(scrollButton);
        scrollButtonState = {
          atBottom: {
            hasOverflow: Boolean(atBottomState.hasOverflow),
            distanceFromBottom: atBottomState.distanceFromBottom || 0,
            visible: atBottomVisible,
            box: atBottomBox,
          },
          scrolled: {
            hasOverflow: Boolean(scrolledState.hasOverflow),
            distanceFromBottom: scrolledState.distanceFromBottom || 0,
            visible: scrollButton.classList.contains('visible') && isVisibleBox(scrolledBox),
            box: scrolledBox,
          },
        };
      }
      const footerControls = [...(footer?.querySelectorAll('.composer-footer-btn') || [])]
        .map((el) => ({
          text: el.textContent.trim().replace(/\\s+/g, ' '),
          box: readScroll(el),
          insideFooter: inside(readBox(footer), readBox(el)),
        }));
      const chips = [...(contextBar?.querySelectorAll('.context-chip') || [])]
        .map((el) => ({
          text: el.textContent.trim().replace(/\\s+/g, ' '),
          box: readScroll(el),
          path: readScroll(el.querySelector('.context-path')),
          insideContextBar: inside(readBox(contextBar), readBox(el)),
        }));

      return {
        viewport: {
          width: window.innerWidth,
          height: window.innerHeight,
          documentClientWidth: document.documentElement.clientWidth,
          documentScrollWidth: document.documentElement.scrollWidth,
        },
        visibleBodyCount: bodies.filter((el) => !el.hidden && getComputedStyle(el).display !== 'none').length,
        composer: readBox(composer),
        body: bodyBox,
        textarea: readBox(textarea),
        actions: readBox(actions),
        send: readBox(send),
        controls: controls.map((control) => ({
          ...control,
          insideBody: inside(bodyBox, control.box),
        })),
        initialControls: initialControls.map((control) => ({
          ...control,
          insideBody: inside(bodyBox, control.box),
        })),
        languageOptions,
        chat: {
          panel: readScroll(panel),
          sidebar: readScroll(sidebar),
          transcript: readScroll(transcript),
          messages: readScroll(messages),
          scrollButton: scrollButtonState,
          footer: readScroll(footer),
          contextBar: readScroll(contextBar),
          footerControls,
          chips,
        },
      };
    })()
  `;

  const result = await withTimeout(page.send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
  }), 15000, 'composer smoke Runtime.evaluate');
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.text || 'Composer smoke evaluation failed');
  }
  return result.result.value;
}

async function evaluateComposerVoiceRuntimeSmoke(page) {
  const expression = String.raw`
    (async () => {
      const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
      const settle = async () => {
        for (let index = 0; index < 8; index += 1) await frame();
      };
      for (let index = 0; index < 90 && !customElements.get('chat-composer'); index += 1) {
        await frame();
      }
      if (!customElements.get('chat-composer')) return { error: 'chat-composer not defined' };
      await settle();

      const composer = document.querySelector('chat-composer');
      if (!composer) return { error: 'missing chat-composer' };
      for (const eventName of [
        'chat-composer-voice-input',
        'chat-composer-wake-listen',
        'chat-composer-voice-response-toggle',
        'chat-composer-voice-command-toggle',
        'chat-composer-voice-language-change',
        'chat-composer-permission-intent',
        'chat-composer-recorder-intent',
        'chat-composer-transcription-intent',
        'chat-composer-voice-approve',
        'chat-composer-voice-cancel',
        'chat-composer-voice-send',
      ]) {
        composer.addEventListener(eventName, (event) => event.stopPropagation());
      }

      const instances = [];
      class MockSpeechRecognition {
        constructor() {
          this.lang = '';
          this.interimResults = false;
          this.continuous = false;
          instances.push(this);
        }

        start() {
          this.started = true;
          this.startLang = this.lang;
          setTimeout(() => this.onstart?.(), 0);
        }

        stop() {
          this.stopped = true;
          setTimeout(() => this.onend?.(), 0);
        }

        abort() {
          this.aborted = true;
        }
      }

      Object.defineProperty(window, 'SpeechRecognition', {
        configurable: true,
        value: MockSpeechRecognition,
      });
      Object.defineProperty(navigator, 'permissions', {
        configurable: true,
        value: { query: async () => ({ state: 'granted' }) },
      });

      composer.setVoiceControls?.({
        input: { visible: true, state: 'idle', enabled: true },
        wakeListen: { visible: true, active: false, commandText: "O'key Agent" },
        response: { visible: false, enabled: true, speaking: false },
        command: { visible: false, enabled: true, active: true, text: 'Commands' },
        language: {
          visible: false,
          enabled: true,
          mode: 'ru',
          options: [
            { mode: 'ru', label: 'RU' },
            { mode: 'es', label: 'ES' },
            { mode: 'en', label: 'EN' },
          ],
        },
      });
      await settle();

      const submissions = [];
      composer.addEventListener('chat-composer-submit', (event) => {
        event.stopPropagation();
        submissions.push(composer.$?.value || '');
      }, { capture: true });

      composer.ref?.voiceInputBtn?.click();
      await settle();
      const activeControls = {
        inputState: composer.ref?.voiceInputBtn?.dataset?.voiceState || '',
        commandVisible: Boolean(composer.ref?.voiceCommandBtn && !composer.ref.voiceCommandBtn.hidden),
        languageVisible: Boolean(composer.ref?.voiceLanguageBtn && !composer.ref.voiceLanguageBtn.hidden),
        activeLanguage: composer.ref?.voiceLanguageBtn?.querySelector('.voice-language-option.active')?.textContent?.trim() || '',
        commandHints: [...(composer.ref?.voiceCommandHints?.querySelectorAll('.voice-command-hint') || [])]
          .map((item) => item.textContent.trim()),
        previewStatus: composer.ref?.voicePreviewStatus?.textContent?.trim() || '',
      };

      instances[0]?.onresult?.({
        results: Object.assign([[{ transcript: 'Build project UI' }]], { length: 1 }),
      });
      await settle();

      composer.ref?.voiceLanguageBtn?.querySelector('[data-voice-language="es"]')?.click();
      await settle();
      instances[1]?.onresult?.({
        results: Object.assign([[{ transcript: 'ahora' }]], { length: 1 }),
      });
      await settle();

      composer.ref?.voiceApproveBtn?.click();
      await settle();
      await settle();

      composer.setVoiceControls?.({
        input: { visible: true, state: 'idle', enabled: true },
        wakeListen: { visible: true, active: false, commandText: "О'кей Агент" },
        response: { visible: false, enabled: true, speaking: false },
        command: { visible: false, enabled: true, active: true, text: 'Commands' },
        language: {
          visible: false,
          enabled: true,
          mode: 'ru',
          options: [
            { mode: 'ru', label: 'RU' },
            { mode: 'es', label: 'ES' },
            { mode: 'en', label: 'EN' },
          ],
        },
      });
      await settle();
      composer.ref?.wakeListenBtn?.click();
      await settle();
      const wakeActiveControls = {
        wakeActive: Boolean(composer.ref?.wakeListenBtn?.classList.contains('listening')),
        commandText: composer.ref?.wakeCommandText?.textContent?.trim() || '',
        inputVisible: Boolean(composer.ref?.voiceInputBtn && !composer.ref.voiceInputBtn.hidden),
        inputState: composer.ref?.voiceInputBtn?.dataset?.voiceState || '',
        commandVisible: Boolean(composer.ref?.voiceCommandBtn && !composer.ref.voiceCommandBtn.hidden),
        languageVisible: Boolean(composer.ref?.voiceLanguageBtn && !composer.ref.voiceLanguageBtn.hidden),
        activeLanguage: composer.ref?.voiceLanguageBtn?.querySelector('.voice-language-option.active')?.textContent?.trim() || '',
        commandHints: [...(composer.ref?.voiceCommandHints?.querySelectorAll('.voice-command-hint') || [])]
          .map((item) => item.textContent.trim()),
        previewHidden: Boolean(composer.ref?.voicePreview?.hidden),
        previewStatus: composer.ref?.voicePreviewStatus?.textContent?.trim() || '',
        recognitionCount: instances.length,
      };
      const wakePhrase = wakeActiveControls.commandText ||
        wakeActiveControls.previewStatus.match(/"([^"]+)"/)?.[1] ||
        "О'кей Агент";
      instances[2]?.onresult?.({
        results: Object.assign([[{ transcript: wakePhrase }]], { length: 1 }),
      });
      await new Promise((resolve) => setTimeout(resolve, 260));
      await settle();
      const wakeMatched = {
        previewStatus: composer.ref?.voicePreviewStatus?.textContent?.trim() || '',
        inputState: composer.ref?.voiceInputBtn?.dataset?.voiceState || '',
        recognitionCount: instances.length,
        wakeRecognitionAborted: Boolean(instances[2]?.aborted),
      };
      instances[3]?.onresult?.({
        results: Object.assign([[{ transcript: 'построй рабочую область' }]], { length: 1 }),
      });
      await settle();
      const wakeDictation = {
        previewStatus: composer.ref?.voicePreviewStatus?.textContent?.trim() || '',
        previewText: composer.getVoicePreviewText?.() || '',
        commandHints: [...(composer.ref?.voiceCommandHints?.querySelectorAll('.voice-command-hint') || [])]
          .map((item) => item.textContent.trim()),
      };
      composer.ref?.voiceCancelBtn?.click();
      await settle();
      const wakeCancel = {
        wakeActive: Boolean(composer.ref?.wakeListenBtn?.classList.contains('listening')),
        previewHidden: Boolean(composer.ref?.voicePreview?.hidden),
        inputState: composer.ref?.voiceInputBtn?.dataset?.voiceState || '',
      };
      composer.ref?.wakeListenBtn?.click();
      await settle();
      const wakeStoppedControls = {
        wakeActive: Boolean(composer.ref?.wakeListenBtn?.classList.contains('listening')),
        commandText: composer.ref?.wakeCommandText?.textContent?.trim() || '',
        responseVisible: Boolean(composer.ref?.voiceResponseBtn && !composer.ref.voiceResponseBtn.hidden),
        commandVisible: Boolean(composer.ref?.voiceCommandBtn && !composer.ref.voiceCommandBtn.hidden),
        languageVisible: Boolean(composer.ref?.voiceLanguageBtn && !composer.ref.voiceLanguageBtn.hidden),
        previewHidden: Boolean(composer.ref?.voicePreview?.hidden),
      };

      return {
        activeControls,
        wakeActiveControls,
        wakeMatched,
        wakeDictation,
        wakeCancel,
        wakeStoppedControls,
        recognition: instances.map((item) => ({
          lang: item.lang,
          startLang: item.startLang,
          started: Boolean(item.started),
          stopped: Boolean(item.stopped),
          aborted: Boolean(item.aborted),
        })),
        previewHidden: Boolean(composer.ref?.voicePreview?.hidden),
        submissions,
        value: composer.$?.value || '',
      };
    })()
  `;

  const result = await withTimeout(page.send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
  }), 15000, 'composer voice runtime smoke Runtime.evaluate');
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.text || 'Composer voice runtime smoke evaluation failed');
  }
  return result.result.value;
}

async function evaluateShowcaseSmoke(page) {
  const expression = String.raw`
    (async () => {
      const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
      const settle = async () => {
        for (let index = 0; index < 8; index += 1) await frame();
      };
      await Promise.all([
        customElements.whenDefined('layout-shell-menu'),
        customElements.whenDefined('layout-node'),
        customElements.whenDefined('cascade-project-panel'),
        customElements.whenDefined('cascade-source-panel'),
        customElements.whenDefined('cascade-docs-panel'),
        customElements.whenDefined('cascade-project-map-panel'),
        customElements.whenDefined('cascade-overview-panel'),
        customElements.whenDefined('cascade-graph-panel'),
        customElements.whenDefined('cascade-ui-panel'),
        customElements.whenDefined('cascade-chat-panel'),
        customElements.whenDefined('cascade-runtime-panel'),
        customElements.whenDefined('cascade-spatial-panel'),
        customElements.whenDefined('cascade-theme-editor'),
        customElements.whenDefined('source-editor'),
        customElements.whenDefined('source-viewer'),
        customElements.whenDefined('sn-tree-panel'),
        customElements.whenDefined('canvas-graph'),
      ]);
      await settle();

      const elementBox = (el, selector = el?.tagName?.toLowerCase?.() || '') => {
        if (!el) return null;
        const rect = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        return {
          selector,
          width: rect.width,
          height: rect.height,
          display: style.display,
          visibility: style.visibility,
          text: el.textContent.trim().replace(/\s+/g, ' ').slice(0, 180),
        };
      };
      const readBox = (selector) => {
        const boxes = [...document.querySelectorAll(selector)].map((el) => elementBox(el, selector));
        return boxes.find(visible) || boxes[0] || null;
      };
      const readAgentChatNode = () => {
        let nodes = [...document.querySelectorAll('panel-layout.lab-layout layout-node')];
        let node = nodes.find((item) => item.getAttribute('node-type') === 'panel' && item.textContent.includes('Agent Chat'));
        if (!node) return null;
        return {
          ...elementBox(node, 'layout-node[panelType=agent-chat]'),
          collapsed: node.hasAttribute('collapsed'),
          collapseDir: node.getAttribute('collapse-dir') || '',
          nodeType: node.getAttribute('node-type') || '',
        };
      };
      const visible = (box) => Boolean(
        box &&
        box.display !== 'none' &&
        box.visibility !== 'hidden' &&
        box.width > 4 &&
        box.height > 4
      );
      const activate = async (projectId, viewId) => {
        location.hash = projectId + '/' + viewId;
        window.dispatchEvent(new HashChangeEvent('hashchange'));
        document.querySelector('layout-shell-menu')?.selectGroup?.(projectId, 'showcase-smoke');
        location.hash = projectId + '/' + viewId;
        window.dispatchEvent(new HashChangeEvent('hashchange'));
        await settle();
        await settle();
        return {
          projectId,
          viewId,
          hash: location.hash,
          activeProject: document.documentElement.dataset.showcaseProject || '',
          activeView: document.documentElement.dataset.showcaseView || '',
          customRailCount: document.querySelectorAll('.agent-chat-rail').length,
          chatPanelCount: document.querySelectorAll('cascade-chat-panel').length,
          composerCount: document.querySelectorAll('chat-composer').length,
          agentChatNode: readAgentChatNode(),
          sidebarLabels: [...document.querySelectorAll('layout-sidebar sidebar-section')]
            .map((row) => row.textContent.trim().replace(/\s+/g, ' ')),
          panels: [...document.querySelectorAll('layout-node')]
            .map((node) => {
              const rect = node.getBoundingClientRect();
              const style = getComputedStyle(node);
              return {
                id: node.getAttribute('data-panel-id') || '',
                width: rect.width,
                height: rect.height,
                display: style.display,
                visibility: style.visibility,
              };
          }),
          overview: readBox('cascade-overview-panel'),
          project: readBox('cascade-project-panel'),
          source: readBox('cascade-source-panel'),
          docs: readBox('cascade-docs-panel'),
          projectMap: readBox('cascade-project-map-panel'),
          graph: readBox('cascade-graph-panel'),
          ui: readBox('cascade-ui-panel'),
          chat: readBox('cascade-chat-panel'),
          theme: readBox('cascade-theme-editor'),
          runtime: readBox('cascade-runtime-panel'),
          spatial: readBox('cascade-spatial-panel'),
          tree: readBox('cascade-project-panel sn-tree-panel'),
          sourceEditor: readBox('cascade-source-panel source-editor'),
          sourceEditorValue: document.querySelector('cascade-source-panel source-editor')?.getContent?.() || '',
          sourceViewer: readBox('cascade-docs-panel source-viewer'),
          canvasGraph: readBox('cascade-project-map-panel canvas-graph'),
          projectFiles: [...document.querySelectorAll('cascade-project-panel .sn-tree-row')]
            .map((row) => row.textContent.trim().replace(/\s+/g, ' ')),
          runtimeFeatures: [...document.querySelectorAll('cascade-runtime-panel')]
            .filter((panel) => panel.getBoundingClientRect().width > 4 && panel.getBoundingClientRect().height > 4)
            .flatMap((panel) => [...panel.querySelectorAll('.workspace-feature-card strong')]
              .map((el) => el.textContent.trim())),
          spatialNodes: [...document.querySelectorAll('cascade-spatial-panel')]
            .filter((panel) => panel.getBoundingClientRect().width > 4 && panel.getBoundingClientRect().height > 4)
            .flatMap((panel) => [...panel.querySelectorAll('.spatial-node')]
              .map((el) => ({
                id: el.dataset.node,
                width: el.getBoundingClientRect().width,
                height: el.getBoundingClientRect().height,
                x: getComputedStyle(el).getPropertyValue('--x').trim(),
                y: getComputedStyle(el).getPropertyValue('--y').trim(),
                scale: getComputedStyle(el).getPropertyValue('--scale').trim(),
              }))),
        };
      };
      const expandAgentChat = async () => {
        await activate('symbiote-ui', 'overview');
        const node = [...document.querySelectorAll('panel-layout.lab-layout layout-node')]
          .find((item) => item.getAttribute('node-type') === 'panel' && item.textContent.includes('Agent Chat'));
        const button = node?.querySelector?.('.collapse-btn');
        button?.click?.();
        await settle();
        await settle();
        return readAgentChatNode();
      };

      return {
        title: document.title,
        shellTitle: document.querySelector('layout-shell-menu')?.getAttribute('title') || '',
        projectPath: document.querySelector('layout-shell-menu')?.getAttribute('project-path') || '',
        customRailCount: document.querySelectorAll('.agent-chat-rail').length,
        chatPanelCount: document.querySelectorAll('cascade-chat-panel').length,
        composerCount: document.querySelectorAll('chat-composer').length,
        agentChatNode: readAgentChatNode(),
        tabs: [...document.querySelectorAll('project-tabs .tab, project-tab-item')]
          .map((tab) => tab.textContent.trim().replace(/\s+/g, ' ')),
        groups: {
          symbiote: await activate('symbiote-ui', 'overview'),
          chat: await activate('chat', 'conversation'),
          dev: await activate('multi-agent-dev', 'source-editor'),
          devDocs: await activate('multi-agent-dev', 'markdown-docs'),
          devGraph: await activate('multi-agent-dev', 'dependency-graph'),
          automation: await activate('automation', 'engine-state'),
          media: await activate('media-generation', 'variants'),
          video: await activate('video-editor', 'studio'),
          data: await activate('data-research', 'report'),
          node: await activate('node-studio', 'pcb-routing'),
          spatial: await activate('spatial-xr', '3d-graph'),
        },
        expandedAgentChat: await expandAgentChat(),
      };
    })()
  `;

  const result = await withTimeout(page.send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
  }), 15000, 'showcase smoke Runtime.evaluate');
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.text || 'Showcase smoke evaluation failed');
  }
  return result.result.value;
}

async function evaluateChatWorkspaceEventFlow(page) {
  const expression = String.raw`
    (async () => {
      const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
      const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const settle = async () => {
        for (let index = 0; index < 8; index += 1) await frame();
      };
      await Promise.all([
        customElements.whenDefined('layout-shell-menu'),
        customElements.whenDefined('cascade-chat-panel'),
        customElements.whenDefined('chat-workspace'),
        customElements.whenDefined('chat-composer'),
        customElements.whenDefined('chat-sidebar-shell'),
        customElements.whenDefined('chat-transcript'),
      ]);
      location.hash = 'chat/conversation';
      window.dispatchEvent(new HashChangeEvent('hashchange'));
      document.querySelector('layout-shell-menu')?.selectGroup?.('chat', 'event-flow-smoke');
      location.hash = 'chat/conversation';
      window.dispatchEvent(new HashChangeEvent('hashchange'));
      await settle();
      await settle();

      const panel = document.querySelector('cascade-chat-panel');
      const workspace = panel?.querySelector('chat-workspace');
      const composer = workspace?.getComposer?.();
      const sidebar = workspace?.getSidebar?.();
      const transcript = workspace?.getTranscript?.();
      if (!panel || !workspace || !composer || !sidebar || !transcript) {
        return {
          error: 'missing chat workspace parts',
          hasPanel: Boolean(panel),
          hasWorkspace: Boolean(workspace),
          hasComposer: Boolean(composer),
          hasSidebar: Boolean(sidebar),
          hasTranscript: Boolean(transcript),
        };
      }
      const spokenResponses = [];
      class MockSpeechSynthesisUtterance {
        constructor(text) {
          this.text = text;
          this.lang = '';
          this.onend = null;
          this.onerror = null;
        }
      }
      Object.defineProperty(window, 'SpeechSynthesisUtterance', {
        configurable: true,
        value: MockSpeechSynthesisUtterance,
      });
      Object.defineProperty(window, 'speechSynthesis', {
        configurable: true,
        value: {
          cancel() {},
          speak(utterance) {
            spokenResponses.push({ text: utterance.text, lang: utterance.lang });
            setTimeout(() => utterance.onend?.(), 0);
          },
        },
      });

      const hostEvents = [];
      panel.addEventListener('cascade-chat-host-flow', (event) => {
        hostEvents.push({
          type: event.detail?.type || '',
          activeChatId: event.detail?.activeChatId || '',
          id: event.detail?.id || '',
          reason: event.detail?.reason || '',
          provider: event.detail?.footerState?.provider || '',
          model: event.detail?.footerState?.model || '',
        });
      });

      sidebar.setCollapsed?.(false);
      await settle();
      const subagentItem = [...sidebar.querySelectorAll('chat-sidebar-sub-item')]
        .find((item) => item.$?.id === 'architecture-audit');
      const subagentRow = subagentItem?.querySelector('.chat-item-child');
      subagentRow?.click();
      await settle();
      const subagentComposerState = {
        activeChatId: panel.dataset.activeChatId || '',
        sidebarActive: [...sidebar.querySelectorAll('chat-sidebar-item, chat-sidebar-sub-item')]
          .find((item) => item.hasAttribute('data-active'))?.$?.id || '',
        ariaDisabled: subagentRow?.getAttribute('aria-disabled') || '',
        lockedRows: sidebar.querySelectorAll('[data-locked]').length,
        lockIcons: sidebar.querySelectorAll('.chat-lock-icon').length,
        composerDisabled: Boolean(composer.querySelector('textarea')?.disabled),
        inputDisabled: Boolean(composer.querySelector('textarea')?.disabled),
        sendDisabled: composer.querySelector('sn-button.btn-send')?.hasAttribute('disabled') || composer.querySelector('sn-button.btn-send')?.getAttribute('aria-disabled') === 'true',
        micDisabled: Boolean(composer.querySelector('button.btn-mic')?.disabled),
      };
      const webmcpItem = [...sidebar.querySelectorAll('chat-sidebar-item, chat-sidebar-sub-item')]
        .find((item) => item.$?.id === 'webmcp');
      webmcpItem?.querySelector('.chat-item, .chat-item-child')?.click();
      await settle();
      const webmcpComposerState = {
        composerDisabled: Boolean(composer.querySelector('textarea')?.disabled),
        inputDisabled: Boolean(composer.querySelector('textarea')?.disabled),
        sendDisabled: composer.querySelector('sn-button.btn-send')?.hasAttribute('disabled') || composer.querySelector('sn-button.btn-send')?.getAttribute('aria-disabled') === 'true',
      };

      const provider = composer.querySelector('select[data-footer-control-id="provider"]');
      if (provider) {
        provider.value = 'codex';
        provider.dispatchEvent(new Event('change', { bubbles: true }));
      }
      await settle();

      const wakeButton = composer.querySelector('button.btn-wake-listen');
      const responseButton = composer.querySelector('button.btn-voice-response');
      wakeButton?.click();
      await settle();
      const voicePreview = composer.getVoicePreviewText?.() || '';
      const voiceState = {
        wakeActive: wakeButton?.classList.contains('listening') || false,
        responseActive: responseButton?.classList.contains('active') || false,
        responseSpeaking: responseButton?.classList.contains('speaking') || false,
        background: workspace.dataset.backgroundState || '',
      };

      const writeInput = (value) => {
        const input = composer.getInputElement?.() || composer.querySelector('textarea');
        input.value = value;
        input.dispatchEvent(new InputEvent('input', {
          bubbles: true,
          inputType: 'insertText',
          data: value,
        }));
      };
      const sendButton = composer.querySelector('sn-button.btn-send');

      writeInput('Stop this mock stream');
      sendButton?.click();
      await pause(260);
      const streamingState = {
        sending: Boolean(composer.$?.isSending),
        background: workspace.dataset.backgroundState || '',
        liveStatus: transcript.querySelector('.live-status-indicator')?.textContent?.trim() || '',
      };
      sendButton?.click();
      await settle();
      const stoppedState = {
        sending: Boolean(composer.$?.isSending),
        background: workspace.dataset.backgroundState || '',
      };

      writeInput('Complete this mock stream');
      composer.querySelector('sn-button.btn-send')?.click();
      await pause(1800);
      await settle();
      for (let i = 0; i < 8 && workspace.dataset.backgroundState !== 'done'; i += 1) {
        await pause(250);
        await settle();
      }

      const messageItems = transcript.$?.messageItems || [];
      const messageDomState = {
        agentMessages: transcript.querySelectorAll('chat-message-item .message.agent').length,
        assistantMessages: transcript.querySelectorAll('chat-message-item .message.assistant').length,
        messageContent: transcript.querySelectorAll('.msg-content').length,
        workSummaries: transcript.querySelectorAll('.work-summary-wrap').length,
        toolCards: transcript.querySelectorAll('.tool-card').length,
        statusBoards: transcript.querySelectorAll('.status-board').length,
        thinkingBlocks: transcript.querySelectorAll('.thinking-block').length,
        codeBlocks: transcript.querySelectorAll('.md-code-block').length,
        tables: transcript.querySelectorAll('.md-table').length,
      };
      const sidebarActive = [...sidebar.querySelectorAll('chat-sidebar-item, chat-sidebar-sub-item')]
        .find((item) => item.hasAttribute('data-active'))?.$?.id || '';
      const footerProvider = composer.querySelector('select[data-footer-control-id="provider"]')?.value || '';
      const finalState = {
        sending: Boolean(composer.$?.isSending),
        background: workspace.dataset.backgroundState || '',
        messageCount: messageItems.length,
        messageRoles: messageItems.map((item) => item.role),
        messageDomState,
        lastText: transcript.textContent.trim().replace(/\s+/g, ' ').slice(-240),
      };

      wakeButton?.click();
      await settle();
      const voiceStoppedState = {
        wakeActive: wakeButton?.classList.contains('listening') || false,
        responseVisible: Boolean(responseButton && !responseButton.hidden),
        commandVisible: Boolean(composer.querySelector('button.btn-voice-command') && !composer.querySelector('button.btn-voice-command').hidden),
        languageVisible: Boolean(composer.querySelector('button.btn-voice-language') && !composer.querySelector('button.btn-voice-language').hidden),
        previewHidden: Boolean(composer.getVoicePreviewElement?.()?.hidden),
      };

      return {
        error: undefined,
        activeChatId: panel.dataset.activeChatId || '',
        hostFlowStep: panel.dataset.hostFlowStep || '',
        hostEventCount: Number(panel.dataset.hostEventCount || 0),
        hostEvents,
        sidebarActive,
        footerProvider,
        subagentComposerState,
        webmcpComposerState,
        voicePreview,
        voiceState,
        voiceStoppedState,
        spokenResponses,
        streamingState,
        stoppedState,
        finalState,
        counts: {
          panels: document.querySelectorAll('cascade-chat-panel').length,
          workspaces: document.querySelectorAll('chat-workspace').length,
          composers: document.querySelectorAll('chat-composer').length,
          transcripts: document.querySelectorAll('chat-transcript').length,
          backgrounds: document.querySelectorAll('cell-bg').length,
        },
      };
    })()
  `;

  const result = await withTimeout(page.send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
  }), 18000, 'chat workspace event flow Runtime.evaluate');
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.text || 'Chat workspace event flow evaluation failed');
  }
  return result.result.value;
}

// Browser smoke is justified here: zero-height graph nodes, SVG trace geometry,
// and compact-mode body visibility are CSS/layout regressions that linkedom cannot prove.
test('layout drawer restores real focus to a shadow-root opener via Escape, backdrop and swipe in a real browser', { timeout: BROWSER_SMOKE_TIMEOUT_MS }, async () => {
  const chromePath = findChrome();
  assertBrowserSmokeRuntime();

  const server = await createStaticServer();
  let chromeSession;
  let page;
  try {
    chromeSession = await launchChromeSession(chromePath, 'drawer focus smoke');
    page = await withTimeout(
      openPage(chromeSession.endpoint, `${server.url}/demo/drawer-focus-lab.html?v=drawer-focus-smoke`),
      22000,
      'drawer focus lab page open'
    );

    const evaluate = async (expression) => {
      const result = await withTimeout(
        page.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }),
        10000,
        'drawer focus evaluate'
      );
      if (result.result?.exceptionDetails) {
        throw new Error(`evaluate failed: ${JSON.stringify(result.result.exceptionDetails).slice(0, 300)}`);
      }
      return result.result?.value;
    };

    await setPageViewport(page, { width: 390, height: 844, mobile: true });
    await delay(600); // let the responsive projection settle into drawer mode

    const ready = await evaluate(`(() => {
      const l = window.__lab.layout;
      return { drawerMode: l.hasAttribute('drawer-mode-active') };
    })()`);
    assert.equal(ready.drawerMode, true, `drawer mode active at 390px: ${JSON.stringify(ready)}`);

    const pressEscape = async () => {
      await page.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
      await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    };
    const swipeCloseStart = async () => {
      const rect = await evaluate(`(() => {
        const n = window.__lab.layout.querySelector('layout-node[mobile-dock="start"][drawer-active-panel]');
        const r = n.getBoundingClientRect();
        return { left: r.left, right: r.right, midY: r.top + r.height / 2 };
      })()`);
      const startX = Math.round(Math.max(rect.left + 40, Math.min(rect.right - 40, rect.right - 60)));
      const y = Math.round(rect.midY);
      await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: startX, y, button: 'left', buttons: 1, clickCount: 1 });
      for (let i = 1; i <= 6; i += 1) {
        await page.send('Input.dispatchMouseEvent', {
          type: 'mouseMoved',
          x: Math.round(startX - (startX - 10) * (i / 6)),
          y, button: 'left', buttons: 1,
        });
      }
      await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 10, y, button: 'left', buttons: 0, clickCount: 1 });
    };

    // --- 1) Escape close: real focus returns to the shadow opener.
    await evaluate(`(() => { window.__lab.opener.focus(); return true; })()`);
    let chain = await evaluate(`window.__lab.deepActive()`);
    assert.deepEqual(chain, ['#opener-host', '#opener'], `opener focused before open: ${chain}`);

    await evaluate(`(() => { window.__lab.layout.openDrawer('start'); return true; })()`);
    await delay(400);
    let openState = await evaluate(`(() => {
      const l = window.__lab.layout;
      const d = l.querySelector('layout-node[mobile-dock="start"][drawer-active-panel]');
      const deep = (node) => {
        while (node?.shadowRoot?.activeElement && node.shadowRoot.activeElement !== node) node = node.shadowRoot.activeElement;
        return node;
      };
      const active = deep(document.activeElement);
      return {
        open: l.hasAttribute('drawer-start-open'),
        role: d?.getAttribute('role'),
        modal: d?.getAttribute('aria-modal'),
        chain: window.__lab.deepActive(),
        focusInDrawer: Boolean(d && active && (d === active || d.contains(active))),
        activeTag: active ? (active.id || active.className || active.localName) : null,
        siblingsInert: Array.from(l.querySelectorAll('layout-node'))
          .filter((n) => n !== d && !n.contains(d) && !d.contains(n))
          .every((n) => n.hasAttribute('inert')),
      };
    })()`);
    assert.equal(openState.open, true, 'drawer open');
    assert.equal(openState.role, 'dialog', 'role=dialog while open');
    assert.equal(openState.modal, 'true', 'aria-modal while open');
    assert.equal(openState.siblingsInert, true, 'background inert while open');
    // Focus belongs to the OPENING panel: the dialog surface or any control
    // inside it (the first reachable control is preferred over the surface).
    assert.equal(openState.focusInDrawer, true,
      `focus moved into the open drawer (active: ${openState.activeTag}, chain: ${openState.chain})`);

    await pressEscape();
    await delay(300);
    let afterEscape = await evaluate(`(() => ({
      open: window.__lab.layout.hasAttribute('drawer-start-open'),
      chain: window.__lab.deepActive(),
    }))()`);
    assert.equal(afterEscape.open, false, 'Escape closes the drawer');
    assert.deepEqual(afterEscape.chain, ['#opener-host', '#opener'],
      `real focus returns to the shadow opener after Escape: ${afterEscape.chain}`);

    // --- 2) Backdrop click close: same return contract.
    await evaluate(`(() => { window.__lab.opener.focus(); window.__lab.layout.openDrawer('start'); return true; })()`);
    await delay(300);
    let backdropRect = await evaluate(`(() => {
      const b = window.__lab.layout.querySelector('.layout-drawer-backdrop');
      const d = window.__lab.layout.querySelector('layout-node[mobile-dock="start"][drawer-active-panel]');
      const r = b?.getBoundingClientRect?.();
      const dr = d?.getBoundingClientRect?.();
      // Click the backdrop area NOT covered by the open drawer (far right).
      return r && { x: Math.round(Math.max(dr.right + 20, r.right - 20)), y: Math.round(r.top + r.height / 2) };
    })()`);
    assert.ok(backdropRect, 'backdrop found');
    await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: backdropRect.x, y: backdropRect.y, button: 'left', buttons: 1, clickCount: 1 });
    await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: backdropRect.x, y: backdropRect.y, button: 'left', buttons: 0, clickCount: 1 });
    await delay(300);
    let afterBackdrop = await evaluate(`(() => ({
      open: window.__lab.layout.hasAttribute('drawer-start-open'),
      chain: window.__lab.deepActive(),
    }))()`);
    assert.equal(afterBackdrop.open, false, 'backdrop click closes the drawer');
    assert.deepEqual(afterBackdrop.chain, ['#opener-host', '#opener'],
      `real focus returns after backdrop close: ${afterBackdrop.chain}`);

    // --- 3) Swipe close: same return contract.
    await evaluate(`(() => { window.__lab.opener.focus(); window.__lab.layout.openDrawer('start'); return true; })()`);
    await delay(300);
    await swipeCloseStart();
    await delay(500);
    let afterSwipe = await evaluate(`(() => ({
      open: window.__lab.layout.hasAttribute('drawer-start-open'),
      chain: window.__lab.deepActive(),
    }))()`);
    assert.equal(afterSwipe.open, false, 'swipe closes the drawer');
    assert.deepEqual(afterSwipe.chain, ['#opener-host', '#opener'],
      `real focus returns after swipe close: ${afterSwipe.chain}`);

    // --- 4) Opener removed before close: no crash, no focus hijack to a
    //        detached node; the record must not leak into the next opening.
    await evaluate(`(() => {
      window.__lab.opener.focus();
      window.__lab.layout.openDrawer('start');
      window.__lab.opener.remove();
      return true;
    })()`);
    await delay(200);
    await pressEscape();
    await delay(300);
    let afterRemoval = await evaluate(`(() => ({
      open: window.__lab.layout.hasAttribute('drawer-start-open'),
      target: window.__lab.layout._drawerFocusReturnTarget,
    }))()`);
    assert.equal(afterRemoval.open, false, 'drawer closes after opener removal');
    assert.equal(afterRemoval.target, null, 'stale opener record is dropped');
  } finally {
    if (page) await page.close().catch(() => {});
    if (chromeSession) await closeChromeSession(chromeSession);
    await server.close();
  }
});


// Geometry stability: two consecutive equal samples. Drawer transitions and
// density changes are observable in layout, so probes wait for the layout to
// settle instead of guessing a delay.
async function waitForStableGeometry(evaluate, expression, message, attempts = 120) {
  let previous = null;
  for (let i = 0; i < attempts; i += 1) {
    const sample = JSON.stringify(await evaluate(expression));
    if (sample === previous) return JSON.parse(sample);
    previous = sample;
    await delay(50);
  }
  throw new Error(`geometry never settled: ${message}`);
}

// Poll an observable predicate instead of sleeping a fixed amount.
async function waitForPredicate(evaluate, expression, message, attempts = 120) {
  for (let i = 0; i < attempts; i += 1) {
    if (await evaluate(expression)) return true;
    await delay(50);
  }
  throw new Error(`timed out waiting for: ${message}`);
}

test('drawer modal owns focus of the opening panel and cycles Tab over a real left+right composition', { timeout: BROWSER_SMOKE_TIMEOUT_MS }, async () => {
  const chromePath = findChrome();
  assertBrowserSmokeRuntime();

  const server = await createStaticServer();
  let chromeSession;
  let page;
  try {
    chromeSession = await launchChromeSession(chromePath, 'drawer modal focus smoke');
    page = await withTimeout(
      openPage(chromeSession.endpoint, `${server.url}/demo/drawer-size-lab.html?v=drawer-modal-focus-smoke`),
      22000,
      'drawer modal lab page open'
    );
    const evaluate = async (expression) => {
      const result = await withTimeout(
        page.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }),
        10000,
        'drawer modal evaluate'
      );
      if (result.result?.exceptionDetails) {
        throw new Error(`evaluate failed: ${JSON.stringify(result.result.exceptionDetails).slice(0, 300)}`);
      }
      return result.result?.value;
    };

    for (let i = 0; i < 200; i += 1) {
      if (await evaluate(`Boolean(window.__lab?.ready?.())`)) break;
      if (i === 199) assert.fail('drawer modal lab never became ready');
      await delay(100);
    }
    await setPageViewport(page, { width: 390, height: 844, mobile: true });
    await waitForPredicate(evaluate, `window.__lab.drawerMode()`, 'drawer mode at 390px');

    const pressTab = async (shift = false) => {
      for (const type of ['rawKeyDown', 'keyUp']) {
        await page.send('Input.dispatchKeyEvent', {
          type, key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9,
          modifiers: shift ? 8 : 0,
        });
      }
      await delay(60);
    };
    // Deep active element plus the modal contract, read from the real DOM.
    const focusState = () => evaluate(`(() => {
      const deep = (node) => {
        while (node?.shadowRoot?.activeElement && node.shadowRoot.activeElement !== node) node = node.shadowRoot.activeElement;
        return node;
      };
      const active = deep(document.activeElement);
      const layout = window.__lab.layout;
      const nodeOf = (component) => [...layout.querySelectorAll('layout-node')].find((n) => {
        const view = [...n.children].find((c) => c.classList?.contains('panel-view'));
        const content = view && [...view.children].find((c) => c.classList?.contains('panel-content'));
        return content?.querySelector(':scope > ' + component);
      });
      const startNode = nodeOf('lab-tree-panel');
      const endNode = nodeOf('lab-agent-panel');
      const inNode = (node, el) => Boolean(node && el && (node === el || node.contains(el)));
      return {
        active: active ? (active.id || active.className || active.localName) : null,
        inStart: inNode(startNode, active),
        inEnd: inNode(endNode, active),
        startModal: startNode?.getAttribute('aria-modal') || null,
        endModal: endNode?.getAttribute('aria-modal') || null,
        inertNodes: [...layout.querySelectorAll('layout-node[inert]')].length,
        totalNodes: layout.querySelectorAll('layout-node').length,
      };
    })()`);

    // (1) The opener is a control of the same layout.
    const opener = await evaluate(`(() => {
      const layout = window.__lab.layout;
      const rail = layout.querySelector('layout-node[data-drawer-dock="end"] .panel-header .header-btn');
      return rail ? { inLayout: layout.contains(rail), label: rail.getAttribute('aria-label') || rail.className } : null;
    })()`);
    assert.ok(opener?.inLayout, `opener is inside the same layout: ${JSON.stringify(opener)}`);

    // (2) Open the agent panel and check ownership of focus + background.
    await evaluate(`window.__lab.openDrawer('end')`);
    await waitForPredicate(evaluate, `document.querySelector('layout-node[data-drawer-dock="end"][drawer-open]')`, 'agent drawer open');
    await waitForStableGeometry(
      evaluate,
      `(() => { const r = window.__lab.headerReport('end')?.node?.getBoundingClientRect?.(); return r ? [r.left, r.width] : null; })()`,
      'agent drawer open geometry'
    );

    const opened = await focusState();
    assert.equal(opened.endModal, 'true', 'the opening panel carries the modal contract');
    assert.ok(opened.inEnd, `focus is inside the opening panel (active: ${opened.active})`);
    assert.ok(!opened.inStart, 'focus did not stay in the other dock');
    assert.ok(opened.inertNodes > 0, `background nodes are inert while open: ${opened.inertNodes}/${opened.totalNodes}`);

    // (3) Tab cycles inside the agent panel, over its real input and buttons.
    const seen = [];
    for (let i = 0; i < 6; i += 1) {
      const state = await focusState();
      assert.ok(state.inEnd, `Tab keeps focus in the drawer (step ${i}, active: ${state.active})`);
      seen.push(state.active);
      await pressTab();
    }
    assert.ok(new Set(seen).size > 1, `Tab visits more than one control: ${JSON.stringify(seen)}`);
    assert.ok(seen.some((id) => String(id).includes('agent')), `the agent input takes part in the cycle: ${JSON.stringify(seen)}`);

    // (4) Shift+Tab walks back inside the same panel, never out to the page.
    for (let i = 0; i < 6; i += 1) {
      await pressTab(true);
      const state = await focusState();
      assert.ok(state.inEnd, `Shift+Tab keeps focus in the drawer (step ${i}, active: ${state.active})`);
    }

    // (5) Closing releases the contract and the background is interactive again.
    await evaluate(`window.__lab.closeDrawer('end')`);
    await waitForPredicate(evaluate, `!document.querySelector('layout-node[data-drawer-dock="end"][drawer-open]')`, 'agent drawer closed');
    const closed = await focusState();
    assert.equal(closed.endModal, null, 'aria-modal released on close');
    assert.equal(closed.inertNodes, 0, 'no background node stays inert after close');
  } finally {
    await page?.close?.();
    await chromeSession?.close?.();
    await server?.close?.();
  }
});

test('drawer touch swipe closes; rails align at 320/390/430', { timeout: BROWSER_SMOKE_TIMEOUT_MS }, async () => {
  const chromePath = findChrome();
  assertBrowserSmokeRuntime();

  const server = await createStaticServer();
  let chromeSession;
  let page;
  try {
    chromeSession = await launchChromeSession(chromePath, 'drawer size smoke');
    page = await withTimeout(
      openPage(chromeSession.endpoint, `${server.url}/demo/drawer-size-lab.html?v=drawer-size-smoke`),
      22000,
      'drawer size lab page open'
    );

    const evaluate = async (expression) => {
      const result = await withTimeout(
        page.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }),
        10000,
        'drawer size evaluate'
      );
      if (result.result?.exceptionDetails) {
        throw new Error(`evaluate failed: ${JSON.stringify(result.result.exceptionDetails).slice(0, 300)}`);
      }
      return result.result?.value;
    };

    // A synthesized touch gesture drives the compositor scroll path; raw
    // dispatchTouchEvent only reaches page handlers in this test harness.
    let touchScroll = async ({ x, y, distance }) => {
      await page.send('Input.synthesizeScrollGesture', {
        x,
        y,
        yDistance: distance,
        speed: 700,
        gestureSourceType: 'touch',
      });
    };

    const swipe = async ({ from, to, y, steps = 6 }) => {
      await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: from, y, button: 'left', buttons: 1, clickCount: 1 });
      for (let i = 1; i <= steps; i += 1) {
        await page.send('Input.dispatchMouseEvent', {
          type: 'mouseMoved', x: Math.round(from + (to - from) * (i / steps)), y, button: 'left', buttons: 1,
        });
      }
      await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: Math.round(to), y, button: 'left', buttons: 0, clickCount: 1 });
    };

    let touchSwipe = async ({ from, to, y, steps = 6 }) => {
      await page.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
      await page.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [{ id: 1, x: from, y, radiusX: 1, radiusY: 1, force: 1 }],
      });
      for (let i = 1; i <= steps; i += 1) {
        let x = Math.round(from + (to - from) * (i / steps));
        await page.send('Input.dispatchTouchEvent', {
          type: 'touchMove',
          touchPoints: [{ id: 1, x, y, radiusX: 1, radiusY: 1, force: 1 }],
        });
      }
      await page.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    };

    const hitsOverlap = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

    // Readiness is observed component state (both docks injected their app
    // component, the tree rendered rows), never a sleep.
    const waitForLab = async (label) => {
      for (let i = 0; i < 200; i += 1) {
        if (await evaluate(`Boolean(window.__lab?.ready?.())`)) return true;
        await delay(100);
      }
      assert.fail(`drawer size lab never became ready: ${label}`);
    };

    // Drive the viewport first: the matrix under test is the mobile one.
    await setPageViewport(page, { width: 320, height: 844, mobile: true });
    await waitForLab('initial mount');

    for (const width of [320, 390, 430]) {
      if (width !== 320) await setPageViewport(page, { width, height: 844, mobile: true });
      // The responsive projection is its own observable, independent of mount.
      await waitForPredicate(evaluate, `window.__lab.drawerMode()`, `drawer mode at ${width}px`);
      await waitForLab(`panels mounted at ${width}px`);

      for (const dock of ['start', 'end']) {
        await evaluate(`window.__lab.openDrawer('${dock}')`);
        await waitForStableGeometry(evaluate, 
          `(() => { const r = window.__lab.headerReport('${dock}')?.node?.getBoundingClientRect?.(); return r ? [r.left, r.width] : null; })()`,
          `${dock}@${width} open`
        );
        const baseline = await evaluate(`(() => {
          const report = window.__lab.headerReport('${dock}');
          let header = report?.node?.querySelector('.panel-header');
          let headerStyle = header ? getComputedStyle(header) : null;
          let menu = header?.querySelector('.panel-menu-toggle');
          let menuRect = menu?.getBoundingClientRect?.();
          let menuGlyphRects = [...(menu?.querySelectorAll('.material-symbols-outlined') || [])]
            .filter((glyph) => glyph.getClientRects().length)
            .map((glyph) => glyph.getBoundingClientRect());
          let actionIcons = [...(header?.querySelectorAll('.panel-actions > .header-btn') || [])]
            .filter((button) => button.getClientRects().length)
            .map((button) => {
              let rect = button.getBoundingClientRect();
              let icon = button.querySelector('.material-symbols-outlined');
              let iconRect = icon?.getBoundingClientRect();
              return iconRect ? {
                label: button.getAttribute('aria-label') || button.className,
                buttonWidth: rect.width,
                buttonCenter: rect.left + rect.width / 2,
                iconCenter: iconRect.left + iconRect.width / 2,
              } : null;
            }).filter(Boolean);
          let headerRect = header?.getBoundingClientRect();
          let glyphs = [...(header?.querySelectorAll('.header-btn .material-symbols-outlined') || [])]
            .filter((glyph) => glyph.getClientRects().length)
            .map((glyph) => {
              let rect = glyph.getBoundingClientRect();
              return { label: glyph.textContent.trim(), centerY: rect.top + rect.height / 2 };
            });
          return {
            controls: report?.controls?.map((c) => ({ label: c.label, rect: c.rect, hit: c.hit })) || [],
            headerCenter: headerRect ? headerRect.left + headerRect.width / 2 : null,
            headerCenterY: headerRect && headerStyle
              ? headerRect.top + (headerRect.height
                + parseFloat(headerStyle.borderTopWidth)
                - parseFloat(headerStyle.borderBottomWidth)) / 2
              : null,
            glyphs,
            menuCenter: menuRect ? menuRect.left + menuRect.width / 2 : null,
            menuGlyphGroupCenter: menuGlyphRects.length
              ? (menuGlyphRects[0].left + menuGlyphRects[menuGlyphRects.length - 1].right) / 2
              : null,
            actionIcons,
            themeGap: headerStyle ? parseFloat(headerStyle.getPropertyValue('--sn-layout-header-gap')) || 2 : null,
            headerPadding: headerStyle ? {
              start: parseFloat(headerStyle.paddingInlineStart),
              end: parseFloat(headerStyle.paddingInlineEnd),
            } : null,
            tree: window.__lab.treeReport(),
          };
        })()`);
        assert.ok(baseline.controls.length >= 2,
          `${dock}@${width}: header exposes real controls (${JSON.stringify(baseline.controls.map((c) => c.label))})`);
        assert.ok(baseline.headerPadding,
          `${dock}@${width}: computed logical header padding is measurable`);
        assert.deepEqual(baseline.glyphs.map((glyph) => glyph.label).sort(), [
          'more_horiz',
          'keyboard_arrow_down',
          dock === 'start' ? 'chevron_left' : 'chevron_right',
          'fullscreen',
        ].sort(), `${dock}@${width}: every expected header glyph is measurable`);
        for (let glyph of baseline.glyphs) {
          assert.ok(Math.abs(glyph.centerY - baseline.headerCenterY) <= 1,
            `${dock}@${width}: ${glyph.label} stays vertically centered in the header ` +
            `(${JSON.stringify({ glyph: glyph.centerY, header: baseline.headerCenterY })})`);
        }
        assert.ok(Math.abs(baseline.menuCenter - baseline.headerCenter) <= 1,
          `${dock}@${width}: menu controls stay centered on the full header despite edge touch padding ` +
          `(${JSON.stringify({ menuCenter: baseline.menuCenter, headerCenter: baseline.headerCenter })})`);
        assert.ok(Math.abs(baseline.menuGlyphGroupCenter - baseline.menuCenter) <= 1,
          `${dock}@${width}: the menu's painted icon group stays centered in its button ` +
          `(${JSON.stringify({ menuGlyphGroupCenter: baseline.menuGlyphGroupCenter, menuCenter: baseline.menuCenter })})`);
        let collapseIcon = baseline.actionIcons.find((icon) => icon.label.toLowerCase().includes('collapse'));
        let fullscreenIcon = baseline.actionIcons.find((icon) => icon.label.toLowerCase().includes('fullscreen'));
        assert.ok(collapseIcon && fullscreenIcon,
          `${dock}@${width}: collapse and fullscreen controls are measurable`);
        for (const icon of [collapseIcon, fullscreenIcon]) {
          assert.ok(Math.abs(icon.iconCenter - icon.buttonCenter) <= 1,
            `${dock}@${width}: ${icon.label} glyph remains centered in its own control ` +
            `(${JSON.stringify({ iconCenter: icon.iconCenter, buttonCenter: icon.buttonCenter })})`);
        }
        let edgePadding = dock === 'start' ? baseline.headerPadding.start : baseline.headerPadding.end;
        let innerPadding = dock === 'start' ? baseline.headerPadding.end : baseline.headerPadding.start;
        assert.ok(
          edgePadding > innerPadding,
          `${dock}@${width}: touch room follows the panel edge ` +
          `(${JSON.stringify(baseline.headerPadding)})`
        );

        for (const control of baseline.controls) {
          assert.ok(control.hit.width > control.rect.width && control.hit.height > control.rect.height,
            `${dock}@${width}: pressable area exceeds the painted box (${control.label}: ${JSON.stringify(control)})`);
        }
        for (let i = 1; i < baseline.controls.length; i += 1) {
          assert.equal(hitsOverlap(baseline.controls[i - 1].hit, baseline.controls[i].hit), false,
            `${dock}@${width}: neighbouring targets must not intersect (${baseline.controls[i - 1].label} / ${baseline.controls[i].label})`);
        }

        // Theme-driven resize: density moves the control box and the touch
        // parameters; the target keeps its non-overlap guarantee.
        await evaluate(`window.__lab.setDensity(1.8)`);
        await waitForStableGeometry(evaluate, 
          `(() => { const r = window.__lab.headerReport('${dock}')?.node?.getBoundingClientRect?.(); return r ? [r.left, r.width] : null; })()`,
          `${dock}@${width} density 1.8`
        );
        const scaled = await evaluate(`(() => {
          const report = window.__lab.headerReport('${dock}');
          return {
            controls: report?.controls?.map((c) => ({ label: c.label, rect: c.rect, hit: c.hit })) || [],
            tree: window.__lab.treeReport(),
          };
        })()`);
        for (let i = 0; i < scaled.controls.length; i += 1) {
          assert.ok(scaled.controls[i].rect.height > baseline.controls[i].rect.height,
            `${dock}@${width}: control box scales with theme density (${scaled.controls[i].label}: ${baseline.controls[i].rect.height} -> ${scaled.controls[i].rect.height})`);
        }
        for (let i = 1; i < scaled.controls.length; i += 1) {
          assert.equal(hitsOverlap(scaled.controls[i - 1].hit, scaled.controls[i].hit), false,
            `${dock}@${width}: scaled targets must not intersect either`);
        }
        const overflow = await evaluate(`(() => {
          const report = window.__lab.headerReport('${dock}');
          const node = report?.node;
          return node ? { scrollWidth: node.scrollWidth, clientWidth: node.clientWidth } : null;
        })()`);
        assert.ok(overflow && overflow.scrollWidth <= overflow.clientWidth + 1,
          `${dock}@${width}: panel does not overflow horizontally after resize (${JSON.stringify(overflow)})`);

        // Gestures stay valid at the new density: coordinates come from the
        // measured panel box, never from a fixed control size.
        await evaluate(`window.__lab.closeDrawer('${dock}')`);
        const box = await evaluate(`(() => {
          const node = window.__lab.headerReport('${dock}')?.node;
          const r = node?.getBoundingClientRect?.();
          return r ? { left: r.left, right: r.right, top: r.top, height: r.height, inner: window.innerWidth, innerH: window.innerHeight } : null;
        })()`);
        assert.ok(box, `${dock}@${width}: panel geometry available for gestures`);

        if (dock === 'start') {
          // Open by dragging from the rail: distance is a share of the measured
          // layout width, so it works whatever the control sizes are.
          const y = Math.round(box.top + box.height / 2);
          await swipe({ from: Math.round(box.left + 16), to: Math.round(box.inner * 0.6), y });
          const openedState = await waitForPredicate(evaluate, `window.__lab.layout.hasAttribute('drawer-start-open')`,
            `start drawer opens by swipe at ${width}px with density 1.8`);
          assert.equal(openedState, true, `start drawer did not open at ${width}px with density 1.8`);

          const openBox = await evaluate(`(() => {
            const r = window.__lab.headerReport('start')?.node?.getBoundingClientRect?.();
            return r ? { left: r.left, right: r.right, top: r.top, height: r.height } : null;
          })()`);
          const closeY = Math.round(openBox.top + openBox.height / 2);
          await touchSwipe({ from: Math.round(openBox.right - 24), to: 8, y: closeY });
          const closedState = await waitForPredicate(evaluate, `!window.__lab.layout.hasAttribute('drawer-start-open')`,
            `start drawer closes by reverse touch swipe at ${width}px`);
          assert.equal(closedState, true,
            `start drawer did not close by reverse touch swipe at ${width}px`);

          // The list really scrolls while the drawer stays put: content
          // scrolling must not be hijacked by the drawer surface.
          await evaluate(`window.__lab.openDrawer('start')`);
          await waitForStableGeometry(evaluate, 
            `(() => { const r = window.__lab.headerReport('start')?.node?.getBoundingClientRect?.(); return r ? [r.left, r.width] : null; })()`,
            `start@${width} re-open for the scroll probe`
          );
          const scrollBox = await evaluate(`(() => {
            const box = window.__lab.scrollBox();
            return box ? { scrollHeight: box.scrollHeight, clientHeight: box.clientHeight, scrollTop: box.scrollTop } : null;
          })()`);
          assert.ok(scrollBox && scrollBox.scrollHeight > scrollBox.clientHeight + 1,
            `tree list really scrolls at ${width}px: ${JSON.stringify(scrollBox)}`);
          // Each width starts from a known position: a list left at its end by
          // the previous width could not prove that scrolling still works.
          await evaluate(`window.__lab.resetScroll()`);
          const scrollStart = await evaluate(`window.__lab.scrollBox()?.scrollTop`);
          // Measure the OPEN panel: the closed rail is only ~32px wide, so
          // reusing its centre would aim the wheel at the rail, not the list.
          const openPanelBox = await evaluate(`(() => {
            const r = window.__lab.headerReport('start')?.node?.getBoundingClientRect?.();
            return r ? { left: r.left, right: r.right, top: r.top, height: r.height } : null;
          })()`);
          assert.ok(openPanelBox && openPanelBox.right - openPanelBox.left > 120,
            `start drawer is open for the scroll probe at ${width}px: ${JSON.stringify(openPanelBox)}`);
          let touchPoint = await evaluate(`(() => {
            const n = window.__lab.headerReport('start')?.node?.getBoundingClientRect?.();
            const box = window.__lab.scrollBox()?.getBoundingClientRect?.();
            if (!n || !box) return null;
            let x = Math.round((n.left + n.right) / 2);
            let y = Math.round((box.top + box.bottom) / 2);
            let el = document.elementFromPoint(x, y);
            return { x, y, insideScroller: x >= box.left && x <= box.right && y >= box.top && y <= box.bottom, hit: el?.className || null };
          })()`);
          assert.ok(touchPoint?.insideScroller,
            `touch point lands inside the scrolling list at ${width}px: ${JSON.stringify(touchPoint)}`);
          await touchScroll({ x: touchPoint.x, y: touchPoint.y, distance: -480 });
          const scrolled = await waitForPredicate(evaluate, `(() => {
            const box = window.__lab.scrollBox();
            return box && box.scrollTop > ${scrollStart};
          })()`, `list scrolls at ${width}px`);
          assert.equal(scrolled, true, `list did not scroll at ${width}px`);
          assert.equal(await evaluate(`window.__lab.layout.hasAttribute('drawer-start-open')`), true,
            `scrolling the list must not close the drawer at ${width}px`);

          // Tree touch parameters follow the same theme: the toggle column and
          // the row height scale with density, and the row never overflows.
          await evaluate(`window.__lab.setDensity(1)`);
          const treeBase = await waitForStableGeometry(evaluate, 
            `(() => { const t = window.__lab.treeReport(); return [t.toggle?.width, t.row?.height]; })()`,
            `tree base @${width}`
          ) && await evaluate(`window.__lab.treeReport()`);
          await evaluate(`window.__lab.setDensity(1.8)`);
          await waitForStableGeometry(evaluate, 
            `(() => { const t = window.__lab.treeReport(); return [t.toggle?.width, t.row?.height]; })()`,
            `tree scaled @${width}`
          );
          const treeScaled = await evaluate(`window.__lab.treeReport()`);
          assert.ok(treeBase.toggle && treeScaled.toggle,
            `tree geometry measured at ${width}px: ${JSON.stringify({ base: treeBase.toggle, scaled: treeScaled.toggle })}`);
          assert.ok(treeScaled.toggle.width > treeBase.toggle.width,
            `tree toggle column scales with theme density at ${width}px (${treeBase.toggle.width} -> ${treeScaled.toggle.width})`);
          assert.ok(treeScaled.row.height > treeBase.row.height,
            `tree row height scales with theme density at ${width}px (${treeBase.row.height} -> ${treeScaled.row.height})`);
          assert.ok(treeScaled.row.scrollWidth <= treeScaled.row.clientWidth + 1,
            `tree row does not overflow after resize at ${width}px: ${JSON.stringify(treeScaled.row)}`);
          assert.ok(treeScaled.label.clientWidth > 0,
            `tree label keeps its column after resize at ${width}px: ${JSON.stringify(treeScaled.label)}`);
        }

        await evaluate(`window.__lab.setDensity(1)`);
        await evaluate(`window.__lab.closeDrawer('${dock}')`);
        let collapsedIcon = await evaluate(`(() => {
          let report = window.__lab.headerReport('${dock}');
          let header = report?.node?.querySelector('.panel-header');
          let icon = header?.querySelector('.type-btn .panel-icon');
          if (!header || !icon) return null;
          let headerRect = header.getBoundingClientRect();
          let iconRect = icon.getBoundingClientRect();
          let railCenter = headerRect.left + headerRect.width / 2;
          return { railCenter, iconCenter: iconRect.left + iconRect.width / 2 };
        })()`);
        assert.ok(collapsedIcon,
          `${dock}@${width}: collapsed rail icon geometry is measurable`);
        assert.ok(Math.abs(collapsedIcon.railCenter - collapsedIcon.iconCenter) <= 1,
          `${dock}@${width}: icon stays centered in the actual rail ` +
          `(${JSON.stringify(collapsedIcon)})`);
      }

    }

    // Narrow desktop with a real mouse pointer: the same gesture surface must
    // work without touch emulation, and the drawer modal contract must hold
    // for a pointer-driven open as well.
    await page.send('Emulation.setTouchEmulationEnabled', { enabled: false });
    await setPageViewport(page, { width: 680, height: 900, mobile: false });
    await waitForPredicate(evaluate, `window.__lab.drawerMode()`, 'drawer mode on a narrow desktop viewport');
    await waitForLab('narrow desktop mount');

    for (const dock of ['start', 'end']) {
      const open = dock === 'start' ? 'drawer-start-open' : 'drawer-end-open';
      await evaluate(`window.__lab.setDensity(1)`);
      await evaluate(`window.__lab.closeDrawer('${dock}')`);
      // The press lands on the rail, so the rail has to be where it is
      // measured. Right after the previous dock closes, the surface is still
      // settling; pressing into a moving rail loses the gesture.
      const closedBox = await waitForStableGeometry(evaluate, `(() => {
        const node = window.__lab.headerReport('${dock}')?.node;
        const r = node?.getBoundingClientRect?.();
        return r ? { left: r.left, right: r.right, top: r.top, height: r.height, inner: window.innerWidth } : null;
      })()`, `narrow desktop ${dock} rail settled`);
      assert.ok(closedBox, `narrow desktop: ${dock} rail geometry available`);

      // Drag away from the closed rail edge: to the right for the start dock,
      // to the left for the end dock. The distance is a share of the measured
      // layout width, never a fixed control size.
      const y = Math.round(closedBox.top + closedBox.height / 2);
      const from = dock === 'start'
        ? Math.round(closedBox.left + 16)
        : Math.round(closedBox.right - 16);
      const to = dock === 'start'
        ? Math.round(closedBox.inner * 0.6)
        : Math.round(closedBox.inner * 0.4);
      await swipe({ from, to, y, steps: 8 });

      // A loaded VM delivers this nine-event mouse chain slowly (measured at
      // ~150ms per event, with the release landing seconds after dispatch), so
      // the wait is sized for delivery rather than for an idle machine. A
      // drawer that never opens still fails, just without a race against the
      // input queue.
      const opened = await waitForPredicate(evaluate, `window.__lab.layout.hasAttribute('${open}')`,
        `${dock} opens by mouse drag on a narrow desktop`, 400);
      assert.equal(opened, true, `${dock} did not open by mouse drag on a narrow desktop`);

      const modalState = await evaluate(`(() => {
        const panel = document.querySelector('layout-node[mobile-dock="${dock}"][drawer-active-panel]');
        const active = document.activeElement;
        const nodes = [...document.querySelectorAll('layout-node')];
        return {
          role: panel?.getAttribute('role') || null,
          ariaModal: panel?.getAttribute('aria-modal') || null,
          focusInside: Boolean(active && panel?.contains?.(active)),
          backgroundInert: nodes.some((n) => n.hasAttribute('inert') && n !== panel && !panel?.contains?.(n)),
        };
      })()`);
      assert.equal(modalState.role, 'dialog', `narrow desktop ${dock}: opening panel owns role=dialog`);
      assert.equal(modalState.ariaModal, 'true', `narrow desktop ${dock}: opening panel owns aria-modal`);
      assert.equal(modalState.focusInside, true,
        `narrow desktop ${dock}: pointer-driven open moves focus into the opening panel (${JSON.stringify(modalState)})`);
      assert.equal(modalState.backgroundInert, true,
        `narrow desktop ${dock}: background panel nodes are inert (${JSON.stringify(modalState)})`);

      const openBox = await evaluate(`(() => {
        const r = window.__lab.headerReport('${dock}')?.node?.getBoundingClientRect?.();
        return r ? { left: r.left, right: r.right, top: r.top, height: r.height } : null;
      })()`);
      const closeY = Math.round(openBox.top + openBox.height / 2);
      await swipe({
        from: dock === 'start' ? Math.round(openBox.right - 24) : Math.round(openBox.left + 24),
        to: dock === 'start' ? 8 : Math.round(closedBox.inner - 8),
        y: closeY,
        steps: 8,
      });
      assert.equal(await waitForPredicate(evaluate, `!window.__lab.layout.hasAttribute('${open}')`,
        `${dock} closes by mouse drag on a narrow desktop`), true,
        `${dock} did not close by mouse drag on a narrow desktop`);

      const released = await evaluate(`(() => {
        const panel = document.querySelector('layout-node[mobile-dock="${dock}"][drawer-active-panel]');
        return {
          role: panel?.getAttribute('role') || null,
          ariaModal: panel?.getAttribute('aria-modal') || null,
          inertNodes: [...document.querySelectorAll('layout-node[inert]')].length,
        };
      })()`);
      assert.equal(released.role, null, `narrow desktop ${dock}: role released on close`);
      assert.equal(released.ariaModal, null, `narrow desktop ${dock}: aria-modal released on close`);
      assert.equal(released.inertNodes, 0, `narrow desktop ${dock}: no background node stays inert after close`);
    }

    // Rotation: a viewport change during a drag must not leave the panel
    // half-open, and a drawer that was open before the rotation must come back
    // with its full modal contract rather than as a plain open panel.
    await evaluate(`window.__lab.openDrawer('start')`);
    assert.equal(await waitForPredicate(evaluate, `window.__lab.layout.hasAttribute('drawer-start-open')`,
      'start drawer open before rotation'), true);
    const beforeRotation = await evaluate(`(() => {
      const node = document.querySelector('layout-node[mobile-dock="start"][drawer-active-panel]');
      return { role: node?.getAttribute('role') || null, inert: document.querySelectorAll('layout-node[inert]').length };
    })()`);
    assert.equal(beforeRotation.role, 'dialog', 'drawer is modal before the rotation');
    assert.ok(beforeRotation.inert > 0, 'background is inert before the rotation');

    await setPageViewport(page, { width: 844, height: 390, mobile: false });
    const crossed = await waitForPredicate(evaluate, `!window.__lab.layout.hasAttribute('drawer-mode-active')`,
      'desktop projection after rotation');
    assert.equal(crossed, true, 'rotating to a wide viewport leaves drawer mode');
    const afterCross = await evaluate(`(() => ({
      inert: document.querySelectorAll('layout-node[inert]').length,
      role: document.querySelector('layout-node[mobile-dock="start"]')?.getAttribute('role') ?? null,
      dragging: document.querySelectorAll('layout-node[drawer-dragging]').length,
    }))()`);
    assert.equal(afterCross.inert, 0, 'the modal contract is released for the desktop projection');
    assert.equal(afterCross.role, null, 'no dialog role survives the projection change');
    assert.equal(afterCross.dragging, 0, 'no node is left in the dragging state');

    await setPageViewport(page, { width: 390, height: 844, mobile: true });
    assert.equal(await waitForPredicate(evaluate, `window.__lab.layout.hasAttribute('drawer-mode-active')`,
      'drawer mode after rotating back'), true);
    assert.equal(await waitForPredicate(evaluate, `window.__lab.layout.hasAttribute('drawer-start-open')`,
      'the drawer is open again after rotating back'), true);
    const restored = await evaluate(`(() => {
      const node = document.querySelector('layout-node[mobile-dock="start"][drawer-active-panel]');
      return { role: node?.getAttribute('role') || null, inert: document.querySelectorAll('layout-node[inert]').length };
    })()`);
    assert.equal(restored.role, 'dialog', 'the modal contract is restored with the projection');
    assert.ok(restored.inert > 0, 'the background is inert again after rotating back');
    await evaluate(`window.__lab.closeDrawer('start')`);

    // A rotation in the middle of a drag cancels the gesture instead of
    // committing it against the new geometry.
    await evaluate(`window.__lab.openDrawer('start')`);
    await waitForStableGeometry(evaluate,
      `(() => { const r = window.__lab.headerReport('start')?.node?.getBoundingClientRect?.(); return r ? [r.left, r.width] : null; })()`,
      'start open for the mid-drag rotation'
    );
    const midDragBox = await evaluate(`(() => {
      const r = window.__lab.headerReport('start')?.node?.getBoundingClientRect?.();
      return r ? { left: r.left, right: r.right, top: r.top, height: r.height } : null;
    })()`);
    const dragY = Math.round(midDragBox.top + midDragBox.height / 2);
    await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: Math.round(midDragBox.right - 40), y: dragY, button: 'left', buttons: 1, clickCount: 1 });
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: Math.round(midDragBox.right - 160), y: dragY, button: 'left', buttons: 1 });
    const gestureLive = await evaluate(`Boolean(window.__lab.layout._drawerGesture)`);
    assert.equal(gestureLive, true, 'a drag is in flight before the rotation');
    // The premise is asserted rather than assumed: the cancellation keys off
    // the viewport, so a viewport that did not change must not cancel.
    await setPageViewport(page, { width: 320, height: 568, mobile: true });
    // A rotation can cancel the drag through the resize path before the
    // release ever arrives. Both routes must end the same way, so the premise
    // accepts either: a live gesture that can see the changed viewport, or a
    // gesture the resize already cancelled.
    const premise = await evaluate(`(() => {
      const l = window.__lab.layout;
      const g = l._drawerGesture;
      return {
        cancelledByResize: !g,
        gestureViewport: g?.viewportWidth ?? null,
        currentViewport: window.innerWidth,
        geometryChanged: g ? l._drawerGestureGeometryChanged(g) : null,
      };
    })()`);
    assert.ok(premise.cancelledByResize || premise.geometryChanged,
      `the rotation either cancels the drag or invalidates its viewport (${JSON.stringify(premise)})`);
    assert.ok(premise.currentViewport > 0, `the viewport really changed (${JSON.stringify(premise)})`);
    await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 40, y: dragY, button: 'left', buttons: 0, clickCount: 1 });
    const afterMidDragRotation = await evaluate(`(() => ({
      gesture: Boolean(window.__lab.layout._drawerGesture),
      open: window.__lab.layout.hasAttribute('drawer-start-open'),
      dragging: document.querySelectorAll('layout-node[drawer-dragging]').length,
      inert: document.querySelectorAll('layout-node[inert]').length,
      role: document.querySelector('layout-node[mobile-dock="start"][drawer-active-panel]')?.getAttribute('role') ?? null,
    }))()`);
    assert.equal(afterMidDragRotation.gesture, false, 'the rotation cancels the in-flight gesture');
    assert.equal(afterMidDragRotation.dragging, 0, 'no node stays in the dragging state');
    // The drawer was open when the drag began, so cancellation restores it to
    // open WITH its modal contract: that is the pre-gesture state, not a leak.
    assert.equal(afterMidDragRotation.open, true,
      `the drawer returns to the state it had when the drag began (${JSON.stringify(afterMidDragRotation)})`);
    assert.equal(afterMidDragRotation.role, 'dialog',
      `the restored open drawer is modal again (${JSON.stringify(afterMidDragRotation)})`);
    assert.ok(afterMidDragRotation.inert > 0,
      `the background is inert again for the restored open drawer (${JSON.stringify(afterMidDragRotation)})`);
    await evaluate(`window.__lab.closeDrawer('start')`);

    // Safe areas: real notch/indicator insets, not a device. The panel must
    // stay flush to the screen edge while its CONTENT moves out of the inset,
    // and the opposite inline edge must not move.
    const INSETS = { top: 47, left: 44, bottom: 34, right: 44 };
    try {
      await page.send('Emulation.setSafeAreaInsetsOverride', { insets: INSETS });
    } catch (error) {
      assert.fail(`safe-area insets could not be emulated in this browser: ${error.message}`);
    }
    for (const dock of ['start', 'end']) {
      const openAttribute = dock === 'start' ? 'drawer-start-open' : 'drawer-end-open';
      await evaluate(`window.__lab.closeDrawer('${dock}')`);
      await evaluate(`window.__lab.openDrawer('${dock}')`);
      assert.equal(await waitForPredicate(evaluate, `window.__lab.layout.hasAttribute('${openAttribute}')`,
        `${dock} open with safe-area insets`), true, `${dock} did not open for the safe-area probe`);
      await waitForStableGeometry(evaluate,
        `(() => { const r = window.__lab.headerReport('${dock}')?.node?.getBoundingClientRect?.(); return r ? [r.left, r.width] : null; })()`,
        `${dock} open with safe-area insets`
      );
      const insets = await evaluate(`(() => {
        const node = document.querySelector('layout-node[node-type="panel"][mobile-dock="${dock}"][drawer-active-panel]');
        const style = node ? getComputedStyle(node) : null;
        const rect = node?.getBoundingClientRect?.();
        const content = node?.querySelector('.panel-content');
        return {
          panelLeft: rect ? Math.round(rect.left) : null,
          panelRight: rect ? Math.round(window.innerWidth - rect.right) : null,
          paddingInlineStart: style ? parseFloat(style.paddingInlineStart) || 0 : null,
          paddingInlineEnd: style ? parseFloat(style.paddingInlineEnd) || 0 : null,
          paddingBlockEnd: style ? parseFloat(style.paddingBlockEnd) || 0 : null,
          contentLeft: content ? Math.round(content.getBoundingClientRect().left) : null,
          backgroundClipsToPaddingBox: style ? style.backgroundClip === 'padding-box' : null,
        };
      })()`);
      const outerGap = dock === 'start' ? INSETS.left : INSETS.right;
      assert.equal(insets.paddingInlineEnd ?? 0, dock === 'start' ? 0 : INSETS.right,
        `safe areas ${dock}: the edge away from the screen is not inset (${JSON.stringify(insets)})`);
      assert.equal(insets.paddingInlineStart ?? 0, dock === 'start' ? INSETS.left : 0,
        `safe areas ${dock}: content clears the screen-edge inset (${JSON.stringify(insets)})`);
      assert.equal(insets.paddingBlockEnd ?? 0, INSETS.bottom,
        `safe areas ${dock}: content clears the home indicator (${JSON.stringify(insets)})`);
      // The panel surface itself still reaches the screen edge on the side it
      // is docked to, so the notch area shows panel background rather than the
      // page behind it. The opposite gap is just the rest of the viewport.
      const edgeGap = dock === 'start' ? insets.panelLeft : insets.panelRight;
      assert.equal(edgeGap, 0,
        `safe areas ${dock}: panel stays flush to its screen edge (${JSON.stringify(insets)})`);
      assert.equal(insets.backgroundClipsToPaddingBox, true,
        `safe areas ${dock}: background covers the inset area`);
      assert.ok((insets.contentLeft ?? 0) >= outerGap,
        `safe areas ${dock}: panel content starts past the inset (${JSON.stringify(insets)})`);
      await evaluate(`window.__lab.closeDrawer('${dock}')`);
    }
    // Without insets nothing moves: env() resolves to 0 and the drawer renders
    // exactly as it did before safe-area support existed.
    await page.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 0, left: 0, bottom: 0, right: 0 } });
    await evaluate(`window.__lab.openDrawer('start')`);
    await waitForStableGeometry(evaluate,
      `(() => { const r = window.__lab.headerReport('start')?.node?.getBoundingClientRect?.(); return r ? [r.left, r.width] : null; })()`,
      'start open without insets'
    );
    const noInsets = await evaluate(`(() => {
      const node = window.__lab.headerReport('start')?.node;
      const style = node ? getComputedStyle(node) : null;
      return style ? {
        paddingInlineStart: parseFloat(style.paddingInlineStart) || 0,
        paddingBlockEnd: parseFloat(style.paddingBlockEnd) || 0,
      } : null;
    })()`);
    assert.deepEqual(noInsets, { paddingInlineStart: 0, paddingBlockEnd: 0 },
      `without safe-area insets the drawer padding is zero (${JSON.stringify(noInsets)})`);
    await evaluate(`window.__lab.closeDrawer('start')`);

    // Reduced motion: the drawer transition collapses to zero, so opening and
    // closing a drawer is a state change rather than an animation. The rail
    // peek's JS guard is covered by a deterministic unit test instead, where
    // matchMedia can be controlled exactly.
    await page.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
    });
    const reduced = await evaluate(`(() => {
      const node = document.querySelector('layout-node[node-type="panel"][mobile-dock="start"]');
      const style = node ? getComputedStyle(node) : null;
      return {
        matches: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
        duration: style?.transitionDuration || null,
      };
    })()`);
    assert.equal(reduced.matches, true, 'reduced-motion media feature is emulated');
    assert.ok(/^(0m?s)(,\s*0m?s)*$/.test(reduced.duration || ''),
      `drawer panels have no transition under reduced motion (${JSON.stringify(reduced)})`);

    // The state contract still holds with motion disabled: the drawer opens
    // and closes exactly as before, just without the transition.
    await evaluate(`window.__lab.openDrawer('start')`);
    assert.equal(await waitForPredicate(evaluate, `window.__lab.layout.hasAttribute('drawer-start-open')`,
      'start drawer opens with reduced motion'), true,
      'reduced motion must not change the open state');
    await evaluate(`window.__lab.closeDrawer('start')`);
    assert.equal(await waitForPredicate(evaluate, `!window.__lab.layout.hasAttribute('drawer-start-open')`,
      'start drawer closes with reduced motion'), true,
      'reduced motion must not change the closed state');
    await page.send('Emulation.setEmulatedMedia', { features: [] });
  } finally {
    if (page) await page.close().catch(() => {});
    if (chromeSession) await closeChromeSession(chromeSession);
    await server.close();
  }
});

test('cascade lab graph nodes render non-empty with route styles and compact mode in a real browser', { timeout: BROWSER_SMOKE_TIMEOUT_MS }, async () => {
  const chromePath = findChrome();
  assertBrowserSmokeRuntime();

  const server = await createStaticServer();
  let chromeSession;
  let page;
  try {
    chromeSession = await launchChromeSession(chromePath, 'graph smoke');
    page = await withTimeout(
      openPage(chromeSession.endpoint, `${server.url}/demo/cascade-theme-lab.html?v=graph-browser-smoke#node-studio/editable-canvas`),
      22000,
      'graph smoke page open'
    );
    const smoke = await evaluateGraphSmoke(page);
    const themeSmoke = await evaluateCascadeThemeSmoke(page);

    assert.equal(smoke.error, undefined);
    assert.ok(smoke.nodeCount >= 9, `expected demo graph nodes, got ${smoke.nodeCount}`);

    const zeroNodes = smoke.nodes.filter((node) => (
      (node.layoutWidth < 24 || node.layoutHeight < 24) &&
      (node.width < 4 || node.height < 4)
    ));
    assert.deepEqual(zeroNodes, []);

    const emptyNodes = smoke.nodes.filter((node) => !node.hasVisibleContent);
    assert.deepEqual(emptyNodes, []);

    const byId = new Map(smoke.nodes.map((node) => [node.id, node]));
    for (const id of ['circle-icon-sample', 'circle-image-sample', 'pill-sample', 'svg-shape-sample', 'comment-sample']) {
      assert.ok(byId.has(id), `expected graph demo node ${id}`);
    }
    assert.equal(byId.get('circle-icon-sample').shape, 'circle');
    assert.equal(byId.get('circle-icon-sample').visibleIcon, true);
    assert.equal(byId.get('circle-image-sample').visibleMedia, true);
    assert.equal(byId.get('pill-sample').shape, 'pill');
    assert.equal(byId.get('svg-shape-sample').shape, 'hexagon');
    assert.equal(byId.get('svg-shape-sample').visibleMedia, true);
    assert.equal(byId.get('comment-sample').shape, 'comment');

    assert.ok(byId.get('svg-shape-sample').shapeStroke);
    assert.ok(byId.get('svg-shape-sample').shapeStrokeWidth);
    assert.ok(byId.get('circle-icon-sample').circleIconSize);
    assert.equal(
      cssNumber(byId.get('circle-icon-sample').iconBox.fontSize),
      cssNumber(byId.get('circle-icon-sample').circleIconSize)
    );
    assert.ok(byId.get('circle-image-sample').circleMediaSize);
    assert.equal(byId.get('circle-image-sample').circleMediaSize, '100%');
    assert.ok(byId.get('circle-image-sample').layoutWidth > 24);
    assert.ok(byId.get('circle-image-sample').layoutHeight > 24);
    assert.ok(byId.get('comment-sample').commentPadding);
    assert.equal(
      cssNumber(byId.get('comment-sample').bodyBox.padding),
      cssNumber(byId.get('comment-sample').commentPadding)
    );
    assert.ok(byId.get('svg-shape-sample').svgBox?.visible || byId.get('svg-shape-sample').svgPathBox?.visible);

    for (const [style, snapshot] of Object.entries(smoke.routing)) {
      assert.equal(snapshot.effectiveStyle, style);
      assert.ok(snapshot.paths.length >= 8, `expected ${style} connection paths`);
      assert.ok(snapshot.paths.every((route) => route.d.startsWith('M ')), `expected ${style} SVG path commands`);
      assert.ok(snapshot.dots.length >= snapshot.paths.length * 2, `expected ${style} connection endpoint dots`);
      assert.ok(snapshot.dots.every((dot) => Number.isFinite(dot.cx) && Number.isFinite(dot.cy) && dot.r > 0));
      assert.ok(snapshot.paths.every((route) => route.stroke && route.stroke !== 'none'));
      assert.ok(snapshot.paths.every((route) => Number.parseFloat(route.strokeWidth) > 0));
    }
    assert.ok(smoke.routing.bezier.paths.some((route) => route.d.includes(' C ')));
    assert.ok(smoke.routing.pcb.paths.some((route) => / [HV] /.test(route.d)));
    assert.ok(smoke.routing.straight.paths.every((route) => route.d.includes(' L ')));
    assert.ok(smoke.routing.straight.paths.every((route) => !/[CHV]/.test(route.d.replace(/^M /, ''))));
    assert.notDeepEqual(smoke.routing.pcb.paths.map((route) => route.d), smoke.routing.bezier.paths.map((route) => route.d));
    assert.notDeepEqual(smoke.routing.straight.paths.map((route) => route.d), smoke.routing.bezier.paths.map((route) => route.d));
    assert.notDeepEqual(smoke.routing.pcb.paths.map((route) => route.d), smoke.routing.straight.paths.map((route) => route.d));
    assert.ok(smoke.compact.hiddenBodies >= smoke.nodeCount - 1);
    assert.equal(smoke.compact.effectiveStyle, smoke.preCompact.effectiveStyle);
    assert.equal(smoke.compact.paths.length, smoke.preCompact.paths.length);
    assert.ok(smoke.compact.paths.every((route) => route.d.startsWith('M ') && / [LHV] /.test(route.d)));
    assert.ok(smoke.compact.dots.length >= smoke.compact.paths.length * 2);
    assert.ok(smoke.compact.dots.every((dot) => Number.isFinite(dot.cx) && Number.isFinite(dot.cy) && dot.r > 0));
    assert.equal(smoke.directPcb.pathStyle, 'pcb');
    assert.equal(smoke.directPcb.error, '', JSON.stringify(smoke.directPcb, null, 2));
    assert.ok(smoke.directPcb.path, 'expected rendered adjacent-node direct PCB path');
    assert.match(smoke.directPcb.path.d, /^M /);
    assert.match(smoke.directPcb.path.d, / [LHV] /);
    assert.doesNotMatch(smoke.directPcb.path.d, / C /);

    assert.equal(themeSmoke.base.root.typeScale, '1.00');
    assert.equal(themeSmoke.scaled.root.typeScale, '1.18');
    assert.equal(themeSmoke.scaled.root.headingScale, '1.24');
    assert.equal(themeSmoke.scaled.root.density, '1.16');
    assert.equal(themeSmoke.scaled.root.outline, '0.72');
    assert.ok(cssNumber(themeSmoke.scaled.primaryButton.fontSize) > cssNumber(themeSmoke.base.primaryButton.fontSize));
    assert.ok(cssNumber(themeSmoke.scaled.graphButton.fontSize) > cssNumber(themeSmoke.base.graphButton.fontSize));
    assert.ok(cssNumber(themeSmoke.scaled.graphIcon.fontSize) > cssNumber(themeSmoke.base.graphIcon.fontSize));
    assert.ok(cssNumber(themeSmoke.scaled.dataCell.fontSize) > cssNumber(themeSmoke.base.dataCell.fontSize));
    assert.ok(cssNumber(themeSmoke.scaled.emptyIcon.fontSize) > cssNumber(themeSmoke.base.emptyIcon.fontSize));
    assert.ok(cssNumber(themeSmoke.scaled.eventFeed.fontSize) > cssNumber(themeSmoke.base.eventFeed.fontSize));
    assert.ok(cssNumber(themeSmoke.scaled.sourceHeader.fontSize) > cssNumber(themeSmoke.base.sourceHeader.fontSize));
    assert.ok(cssNumber(themeSmoke.scaled.statusIcon.fontSize) > cssNumber(themeSmoke.base.statusIcon.fontSize));
    assert.ok(cssNumber(themeSmoke.scaled.defaultButton.padding) > cssNumber(themeSmoke.base.defaultButton.padding));
    assert.ok(cssNumber(themeSmoke.scaled.graphStats.padding) > cssNumber(themeSmoke.base.graphStats.padding));
    assert.ok(cssNumber(themeSmoke.scaled.dataCell.padding) > cssNumber(themeSmoke.base.dataCell.padding));
    assert.ok(cssNumber(themeSmoke.scaled.statusRibbon.padding) > cssNumber(themeSmoke.base.statusRibbon.padding));
    assert.ok(cssNumber(themeSmoke.scaled.primaryButton.borderLeftWidth) >= cssNumber(themeSmoke.base.primaryButton.borderLeftWidth));
    assert.ok(cssNumber(themeSmoke.scaled.dataCell.borderTopWidth) >= cssNumber(themeSmoke.base.dataCell.borderTopWidth));
    assert.ok(contrastRatio(
      themeSmoke.scaled.primaryButton.color,
      themeSmoke.scaled.primaryButton.backgroundColor
    ) >= 4.5);
    const tabIconColors = new Set(themeSmoke.scaled.tabItems.map((item) => item.iconColor));
    assert.ok(tabIconColors.size >= 3, `expected rotated tab accent colors, got ${[...tabIconColors].join(', ')}`);
  } finally {
    await page?.close?.();
    await closeChromeSession(chromeSession);
    await server.close();
  }
});

// Browser smoke is justified here: recipe theme application, computed contrast,
// and module-family surface sizing require actual CSS cascade and layout.
test('design protocol applies recipe themes and policy diagnostics in a real browser', { timeout: BROWSER_SMOKE_TIMEOUT_MS }, async () => {
  const chromePath = findChrome();
  assertBrowserSmokeRuntime();

  const server = await createStaticServer();
  let chromeSession;
  let page;
  try {
    chromeSession = await launchChromeSession(chromePath, 'design protocol theme smoke');
    page = await withTimeout(
      openPage(chromeSession.endpoint, `${server.url}/demo/cascade-theme-lab.html?v=design-protocol-theme-smoke#node-studio/editable-canvas`),
      22000,
      'design protocol theme smoke page open'
    );
    const smoke = await evaluateDesignProtocolThemeSmoke(page);

    assert.equal(smoke.invalidMode.status, 'blocked');
    assert.equal(smoke.invalidMode.violations[0].parameter, 'mode');
    assert.equal(smoke.invalidMode.suggestedPatches[0].value, 'dark');

    for (const key of ['agent', 'editor', 'presentation']) {
      const snapshot = smoke[key];
      assert.equal(snapshot.blockedCount, 0, JSON.stringify(snapshot, null, 2));
      assert.ok(['pass', 'warn'].includes(snapshot.validationStatus), JSON.stringify(snapshot, null, 2));
      assert.ok(snapshot.root.hue, JSON.stringify(snapshot, null, 2));
      assert.notEqual(snapshot.root.panel, '', JSON.stringify(snapshot, null, 2));
      assert.ok(snapshot.primaryButton.width > 40, JSON.stringify(snapshot, null, 2));
      assert.ok(snapshot.primaryButton.height > 20, JSON.stringify(snapshot, null, 2));
      assert.ok(snapshot.composer.width > 40, JSON.stringify(snapshot, null, 2));
      assert.ok(snapshot.graphButton.width > 40, JSON.stringify(snapshot, null, 2));
      assert.ok(snapshot.dataCell.height > 12, JSON.stringify(snapshot, null, 2));
      assert.ok(snapshot.sourceHeader.height > 12, JSON.stringify(snapshot, null, 2));
      assert.ok(contrastRatio(
        snapshot.primaryButton.color,
        snapshot.primaryButton.backgroundColor
      ) >= 4.5, JSON.stringify(snapshot, null, 2));
    }

    assert.notEqual(smoke.agent.root.density, smoke.presentation.root.density);
    assert.notEqual(smoke.editor.root.hue, smoke.presentation.root.hue);
    assert.ok(cssNumber(smoke.presentation.root.typeScale) >= cssNumber(smoke.agent.root.typeScale));
  } finally {
    await page?.close?.();
    await closeChromeSession(chromeSession);
    await server.close();
  }
});

// Browser smoke is justified here: force-gravity clustering depends on the
// worker, canvas lifecycle, theme rendering, and real animation frames.
test('canvas-graph semantic force gravity visual groups stay clustered in a real browser', { timeout: BROWSER_SMOKE_TIMEOUT_MS }, async () => {
  const chromePath = findChrome();
  assertBrowserSmokeRuntime();

  const server = await createStaticServer();
  let chromeSession;
  let page;
  try {
    chromeSession = await launchChromeSession(chromePath, 'canvas-graph gravity visual smoke');
    page = await withTimeout(
      openPage(chromeSession.endpoint, `${server.url}/demo/cascade-theme-lab.html?v=canvas-graph-gravity-visual`),
      22000,
      'canvas-graph gravity visual page open'
    );
    const smoke = await evaluateCanvasGraphGravityVisualSmoke(page);

    assert.equal(smoke.nodeCount, 21, JSON.stringify(smoke, null, 2));
    assert.equal(smoke.positionCount, 21, JSON.stringify(smoke, null, 2));
    assert.equal(smoke.groupCount, 3, JSON.stringify(smoke, null, 2));
    assert.ok(smoke.tickCount > 8, JSON.stringify(smoke, null, 2));
    assert.ok(smoke.groupDistance > 0, JSON.stringify(smoke, null, 2));
    assert.ok(smoke.groupStrength > 0, JSON.stringify(smoke, null, 2));
    assert.ok(smoke.meanWithin > 0, JSON.stringify(smoke, null, 2));
    assert.ok(smoke.minBetween > 0, JSON.stringify(smoke, null, 2));
    assert.ok(smoke.separationRatio > 1.8, JSON.stringify(smoke, null, 2));
    assert.ok(smoke.nonBlankPixels > 8, JSON.stringify(smoke, null, 2));
    for (const center of Object.values(smoke.centers)) {
      assert.equal(center.count, 7, JSON.stringify(smoke, null, 2));
      assert.ok(Number.isFinite(center.x), JSON.stringify(smoke, null, 2));
      assert.ok(Number.isFinite(center.y), JSON.stringify(smoke, null, 2));
    }
  } finally {
    await page?.close?.();
    await closeChromeSession(chromeSession);
    await server.close();
  }
});

// Browser smoke is justified here: repeated drag/pan uses real pointer events,
// native scroll state, and layout transforms that linkedom cannot model.
test('node-canvas flow-scroll drag keeps repeated pan gestures continuous', { timeout: BROWSER_SMOKE_TIMEOUT_MS }, async () => {
  const chromePath = findChrome();
  assertBrowserSmokeRuntime();

  const server = await createStaticServer();
  let chromeSession;
  let page;
  try {
    chromeSession = await launchChromeSession(chromePath, 'flow-scroll drag smoke');
    page = await withTimeout(
      openPage(chromeSession.endpoint, `${server.url}/demo/cascade-theme-lab.html?v=flow-scroll-drag-smoke`),
      22000,
      'flow-scroll drag page open'
    );
    const smoke = await evaluateFlowScrollDragSmoke(page);

    assert.equal(smoke.initial.panY, 0);
    assert.equal(smoke.initial.willChange, 'auto');
    assert.equal(smoke.afterFirst.panY, 0);
    assert.equal(smoke.afterSecond.panY, 0);
    assert.ok(smoke.afterFirst.scrollTop > smoke.initial.scrollTop, JSON.stringify(smoke, null, 2));
    assert.ok(smoke.afterSecond.scrollTop > smoke.afterFirst.scrollTop, JSON.stringify(smoke, null, 2));
    assert.ok(
      Math.abs(smoke.afterSecond.contentTop - smoke.afterFirst.contentTop) <= 16,
      JSON.stringify(smoke, null, 2)
    );
    await page.close();
    page = await withTimeout(
      openPage(chromeSession.endpoint, `${server.url}/demo/standalone-theme-fixture.html?v=show-visual-settlement-smoke`),
      22000,
      'show visual settlement page open'
    );
    const settlement = await evaluateShowVisualSettlementSmoke(page);
    assert.equal(settlement.receipt.status, 'settled', JSON.stringify(settlement, null, 2));
    assert.equal(settlement.receipt.motion, 'scroll', JSON.stringify(settlement, null, 2));
    assert.equal(settlement.receipt.reason, 'scrollend-and-stable', JSON.stringify(settlement, null, 2));
    assert.equal(settlement.receipt.nativeScrollEndSupported, true, JSON.stringify(settlement, null, 2));
    assert.ok(settlement.receipt.scrollEvents > 0, JSON.stringify(settlement, null, 2));
    assert.ok(settlement.receipt.scrollEndEvents > 0, JSON.stringify(settlement, null, 2));
    assert.ok(Number.isFinite(settlement.scrollEndAtMs), JSON.stringify(settlement, null, 2));
    assert.ok(settlement.preResolutionMovingFrames >= 5, JSON.stringify(settlement, null, 2));
    assert.ok(settlement.afterResolution.length >= 5, JSON.stringify(settlement, null, 2));
    for (const record of settlement.afterResolution) {
      assert.ok(Math.abs(record.scrollTop - settlement.terminal.scrollTop) <= 0.1, JSON.stringify(settlement, null, 2));
      assert.ok(Math.abs(record.targetTop - settlement.terminal.targetTop) <= 0.1, JSON.stringify(settlement, null, 2));
    }
    assert.deepEqual(settlement.warnings, [], JSON.stringify(settlement, null, 2));
    assert.deepEqual(settlement.errors, [], JSON.stringify(settlement, null, 2));
  } finally {
    await page?.close?.();
    await closeChromeSession(chromeSession);
    await server.close();
  }
});

// Browser smoke is justified here: multi-node focus is viewport geometry that
// depends on rendered graph-node dimensions and canvas transform behavior.
test('node-canvas focuses multiple nodes by fitting them into the viewport', { timeout: BROWSER_SMOKE_TIMEOUT_MS }, async () => {
  const chromePath = findChrome();
  assertBrowserSmokeRuntime();

  const server = await createStaticServer();
  let chromeSession;
  let page;
  try {
    chromeSession = await launchChromeSession(chromePath, 'multi-node focus smoke');
    page = await withTimeout(
      openPage(chromeSession.endpoint, `${server.url}/demo/cascade-theme-lab.html?v=multi-node-focus-smoke`),
      22000,
      'multi-node focus page open'
    );
    const smoke = await evaluateNodeCanvasMultiFocusSmoke(page);

    assert.equal(smoke.ok, true, JSON.stringify(smoke, null, 2));
    assert.equal(smoke.allFocusedVisible, true, JSON.stringify(smoke, null, 2));
    assert.equal(smoke.focused.find((node) => node.id === 'hero')?.selected, true);
    assert.ok(smoke.zoom > 0 && smoke.zoom <= 1, JSON.stringify(smoke, null, 2));
  } finally {
    await page?.close?.();
    await closeChromeSession(chromeSession);
    await server.close();
  }
});

test('agent workspace demo exposes the public feature showcase groups', { timeout: SHOWCASE_BROWSER_SMOKE_TIMEOUT_MS }, async () => {
  const chromePath = findChrome();
  assertBrowserSmokeRuntime();

  const server = await createStaticServer();
  let chromeSession;
  let page;
  try {
    chromeSession = await launchChromeSession(chromePath, 'showcase smoke');
    page = await withTimeout(
      openPage(chromeSession.endpoint, `${server.url}/demo/cascade-theme-lab.html?v=agent-workspace-showcase-smoke`),
      22000,
      'showcase smoke page open'
    );
    await setPageViewport(page, { width: 1024, height: 768 });
    const smoke = await evaluateShowcaseSmoke(page);
    const isVisible = (box) => Boolean(
      box &&
      box.display !== 'none' &&
      box.visibility !== 'hidden' &&
      box.width > 4 &&
      box.height > 4
    );

    assert.match(smoke.title, /Showcase Demo/);
    assert.equal(smoke.shellTitle, 'symbiote-ui Showcase');
    assert.equal(smoke.projectPath, 'project-type workspaces / agent constructor');
    assert.equal(smoke.customRailCount, 0);
    assert.equal(smoke.chatPanelCount, 1);
    assert.equal(smoke.composerCount, 1);
    assert.equal(smoke.agentChatNode?.collapsed, true);
    assert.equal(smoke.agentChatNode?.collapseDir, 'horizontal');
    assert.equal(smoke.expandedAgentChat?.collapsed, false);
    assert.ok(
      smoke.expandedAgentChat?.width >= 300,
      `expanded agent chat should keep a normal assistant width: ${JSON.stringify(smoke.expandedAgentChat)}`
    );
    for (const label of [
      'Symbiote UI',
      'Chat',
      'Multi-Agent Dev',
      'Automation',
      'Media Generation',
      'Video Editor',
      'Data / Research',
      'Node Studio',
      'Spatial / XR',
    ]) {
      assert.ok(
        smoke.tabs.some((tab) => tab.includes(label)),
        `expected demo tab ${label}`
      );
    }

    assert.equal(smoke.groups.symbiote.hash, '#symbiote-ui/overview');
    assert.equal(smoke.groups.symbiote.activeProject, 'symbiote-ui');
    assert.equal(smoke.groups.symbiote.activeView, 'overview');
    assert.ok(isVisible(smoke.groups.symbiote.overview), JSON.stringify(smoke.groups.symbiote, null, 2));
    assert.equal(isVisible(smoke.groups.symbiote.project), false);
    assert.equal(isVisible(smoke.groups.symbiote.graph), false);
    assert.equal(smoke.groups.symbiote.customRailCount, 0);
    assert.equal(smoke.groups.symbiote.chatPanelCount, 1);
    assert.equal(smoke.groups.symbiote.composerCount, 1);
    assert.equal(smoke.groups.symbiote.agentChatNode?.collapsed, true);
    assert.ok(smoke.groups.symbiote.sidebarLabels.some((label) => label.includes('Overview')));
    assert.ok(smoke.groups.symbiote.sidebarLabels.some((label) => label.includes('Component roles')));
    assert.ok(smoke.groups.symbiote.sidebarLabels.some((label) => label.includes('Engine link')));

    assert.equal(smoke.groups.chat.hash, '#chat/conversation');
    assert.equal(smoke.groups.chat.activeProject, 'chat');
    assert.ok(isVisible(smoke.groups.chat.chat), JSON.stringify(smoke.groups.chat, null, 2));
    assert.equal(smoke.groups.chat.chatPanelCount, 1);
    assert.equal(smoke.groups.chat.composerCount, 1);
    assert.equal(smoke.groups.chat.agentChatNode, null);
    assert.equal(isVisible(smoke.groups.chat.runtime), false);
    assert.equal(isVisible(smoke.groups.chat.theme), false);
    assert.ok(smoke.groups.chat.sidebarLabels.some((label) => label.includes('Voice controls')));

    assert.equal(smoke.groups.dev.hash, '#multi-agent-dev/source-editor');
    assert.equal(smoke.groups.dev.activeProject, 'multi-agent-dev');
    assert.equal(smoke.groups.dev.activeView, 'source-editor');
    assert.ok(isVisible(smoke.groups.dev.project), JSON.stringify(smoke.groups.dev, null, 2));
    assert.ok(isVisible(smoke.groups.dev.source), JSON.stringify(smoke.groups.dev, null, 2));
    assert.ok(isVisible(smoke.groups.dev.sourceEditor));
    assert.match(smoke.groups.dev.sourceEditorValue, /createRuntimeUiController/);
    assert.equal(isVisible(smoke.groups.dev.sourceViewer), false);
    assert.equal(isVisible(smoke.groups.dev.canvasGraph), false);
    assert.ok(smoke.groups.dev.projectFiles.some((item) => item.includes('agent-workspace.md')));

    assert.equal(smoke.groups.devDocs.hash, '#multi-agent-dev/markdown-docs');
    assert.ok(isVisible(smoke.groups.devDocs.project), JSON.stringify(smoke.groups.devDocs, null, 2));
    assert.ok(isVisible(smoke.groups.devDocs.docs), JSON.stringify(smoke.groups.devDocs, null, 2));
    assert.ok(isVisible(smoke.groups.devDocs.sourceViewer));
    assert.equal(isVisible(smoke.groups.devDocs.sourceEditor), false);
    assert.ok(smoke.groups.devDocs.sourceViewer.text.includes('Agent workspace'));

    assert.equal(smoke.groups.devGraph.hash, '#multi-agent-dev/dependency-graph');
    assert.ok(isVisible(smoke.groups.devGraph.projectMap), JSON.stringify(smoke.groups.devGraph, null, 2));
    assert.ok(isVisible(smoke.groups.devGraph.canvasGraph));
    assert.equal(isVisible(smoke.groups.devGraph.sourceEditor), false);

    assert.equal(smoke.groups.automation.hash, '#automation/engine-state');
    assert.ok(isVisible(smoke.groups.automation.runtime), JSON.stringify(smoke.groups.automation, null, 2));
    assert.ok(smoke.groups.automation.sidebarLabels.some((label) => label.includes('Execution logs')));

    assert.equal(smoke.groups.media.hash, '#media-generation/variants');
    assert.ok(isVisible(smoke.groups.media.ui), JSON.stringify(smoke.groups.media, null, 2));
    assert.ok(smoke.groups.media.sidebarLabels.some((label) => label.includes('Variants')));

    assert.equal(smoke.groups.video.hash, '#video-editor/studio');
    assert.ok(isVisible(smoke.groups.video.graph), JSON.stringify(smoke.groups.video, null, 2));
    assert.ok(smoke.groups.video.sidebarLabels.some((label) => label.includes('Studio')));
    assert.ok(smoke.groups.video.sidebarLabels.some((label) => label.includes('Render queue')));

    assert.equal(smoke.groups.data.hash, '#data-research/report');
    assert.ok(isVisible(smoke.groups.data.project), JSON.stringify(smoke.groups.data, null, 2));
    assert.ok(smoke.groups.data.sidebarLabels.some((label) => label.includes('Report')));

    assert.equal(smoke.groups.node.hash, '#node-studio/pcb-routing');
    assert.ok(isVisible(smoke.groups.node.graph), JSON.stringify(smoke.groups.node, null, 2));
    assert.ok(smoke.groups.node.sidebarLabels.some((label) => label.includes('PCB routing')));

    assert.equal(smoke.groups.spatial.hash, '#spatial-xr/3d-graph');
    assert.ok(isVisible(smoke.groups.spatial.spatial), JSON.stringify(smoke.groups.spatial, null, 2));
    assert.ok(isVisible(smoke.groups.spatial.graph));
    assert.equal(smoke.groups.spatial.customRailCount, 0);
    assert.equal(smoke.groups.spatial.chatPanelCount, 1);
    assert.equal(smoke.groups.spatial.agentChatNode?.collapsed, true);

    assert.deepEqual(smoke.groups.automation.runtimeFeatures, [
      'runtime-ui-v1',
      'WebMCP descriptors',
      'layout actions',
      'SSR-safe core',
    ]);
    assert.deepEqual(
      smoke.groups.spatial.spatialNodes.map((node) => node.id),
      ['project', 'runtime', 'ui', 'voice', 'xr']
    );
    assert.ok(smoke.groups.spatial.spatialNodes.every((node) => node.width > 20 && node.height > 20));
    assert.ok(smoke.groups.spatial.spatialNodes.every((node) => node.scale));
  } finally {
    await page?.close?.();
    await closeChromeSession(chromeSession);
    await server.close();
  }
});

test('showcase chat workspace exercises host event flow through library primitives', { timeout: BROWSER_SMOKE_TIMEOUT_MS }, async () => {
  const chromePath = findChrome();
  assertBrowserSmokeRuntime();

  const server = await createStaticServer();
  let chromeSession;
  let page;
  try {
    chromeSession = await launchChromeSession(chromePath, 'chat workspace event flow smoke');
    page = await withTimeout(
      openPage(chromeSession.endpoint, `${server.url}/demo/cascade-theme-lab.html?v=chat-workspace-event-flow-smoke#chat/conversation`),
      22000,
      'chat workspace event flow page open'
    );
    await setPageViewport(page, { width: 1100, height: 760 });
    await page.send('Runtime.evaluate', {
      expression: String.raw`
        (() => {
          if (navigator.permissions) {
            navigator.permissions.query = async (descriptor) => {
              if (descriptor.name === 'microphone') {
                return { state: 'granted' };
              }
              return { state: 'denied' };
            };
          }
          if (navigator.mediaDevices) {
            navigator.mediaDevices.getUserMedia = async () => {
              return {
                getTracks() {
                  return [{
                    stop() {}
                  }];
                }
              };
            };
          }
          const mockSpeechRecognition = class {
            constructor() {
              this.lang = '';
              this.continuous = false;
              this.interimResults = false;
            }
            start() {
              setTimeout(() => {
                if (this.onstart) this.onstart();
                setTimeout(() => {
                  if (this.onresult) {
                    this.onresult({
                      resultIndex: 0,
                      results: [
                        Object.assign([
                          { transcript: 'wake listening active' }
                        ], { isFinal: true })
                      ]
                    });
                  }
                }, 100);
              }, 50);
            }
            stop() {
              if (this.onend) this.onend();
            }
            abort() {
              if (this.onend) this.onend();
            }
          };
          window.SpeechRecognition = mockSpeechRecognition;
          window.webkitSpeechRecognition = mockSpeechRecognition;
        })()
      `,
      awaitPromise: true,
    });
    const flow = await evaluateChatWorkspaceEventFlow(page);

    assert.equal(flow.error, undefined, JSON.stringify(flow, null, 2));
    assert.deepEqual(flow.counts, {
      panels: 1,
      workspaces: 1,
      composers: 1,
      transcripts: 1,
      backgrounds: 1,
    });
    assert.equal(flow.activeChatId, 'webmcp');
    assert.equal(flow.sidebarActive, 'webmcp');
    assert.equal(flow.footerProvider, 'codex');
    assert.equal(flow.subagentComposerState.activeChatId, 'architecture-audit');
    assert.equal(flow.subagentComposerState.sidebarActive, 'architecture-audit');
    assert.equal(flow.subagentComposerState.ariaDisabled, '');
    assert.equal(flow.subagentComposerState.lockedRows, 0);
    assert.equal(flow.subagentComposerState.lockIcons, 0);
    assert.equal(flow.subagentComposerState.composerDisabled, true);
    assert.equal(flow.subagentComposerState.inputDisabled, true);
    assert.equal(flow.subagentComposerState.sendDisabled, true);
    assert.equal(flow.subagentComposerState.micDisabled, true);
    assert.equal(flow.webmcpComposerState.composerDisabled, false);
    assert.equal(flow.webmcpComposerState.inputDisabled, false);
    assert.equal(flow.webmcpComposerState.sendDisabled, false);
    assert.ok(flow.hostEventCount >= 8, JSON.stringify(flow.hostEvents, null, 2));
    assert.ok(flow.hostEvents.some((event) => event.type === 'select-chat' && event.activeChatId === 'webmcp'));
    assert.ok(flow.hostEvents.some((event) => event.type === 'footer-intent' && event.id === 'provider' && event.provider === 'codex'));
    assert.ok(flow.hostEvents.some((event) => event.type === 'stream-start'));
    assert.ok(flow.hostEvents.some((event) => event.type === 'stream-stop' && event.reason === 'manual-stop'));
    assert.ok(flow.hostEvents.some((event) => event.type === 'stream-tool'));
    assert.ok(flow.hostEvents.some((event) => event.type === 'stream-responding'));
    assert.ok(flow.hostEvents.some((event) => event.type === 'stream-complete'));
    assert.equal(flow.voicePreview, '');
    assert.equal(flow.voiceState.wakeActive, true);
    assert.equal(flow.voiceState.responseActive, true);
    assert.equal(flow.voiceStoppedState.wakeActive, false);
    assert.equal(flow.voiceStoppedState.responseVisible, false);
    assert.equal(flow.voiceStoppedState.commandVisible, false);
    assert.equal(flow.voiceStoppedState.languageVisible, false);
    assert.equal(flow.voiceStoppedState.previewHidden, true);
    assert.equal(flow.streamingState.sending, true);
    assert.match(flow.streamingState.background, /streaming|thinking|tool|responding/);
    assert.match(flow.streamingState.liveStatus, /Planning|Running|Writing/);
    assert.equal(flow.stoppedState.sending, false);
    assert.equal(flow.stoppedState.background, 'stop');
    assert.equal(flow.finalState.sending, false);
    assert.equal(flow.finalState.background, 'done');
    assert.equal(flow.spokenResponses.length, 1);
    assert.match(flow.spokenResponses[0].text, /Mock host adapter handled/);
    assert.equal(flow.spokenResponses[0].lang, 'ru-RU');
    assert.ok(flow.finalState.messageCount >= 5);
    assert.ok(flow.finalState.messageRoles.includes('agent'));
    assert.ok(flow.finalState.messageRoles.includes('tool'));
    assert.ok(flow.finalState.messageRoles.includes('board'));
    assert.ok(flow.finalState.messageRoles.includes('thinking'));
    assert.ok(flow.finalState.messageDomState.agentMessages >= 1, JSON.stringify(flow.finalState.messageDomState));
    assert.equal(flow.finalState.messageDomState.assistantMessages, 0);
    assert.ok(flow.finalState.messageDomState.workSummaries >= 1, JSON.stringify(flow.finalState.messageDomState));
    assert.ok(flow.finalState.messageDomState.toolCards >= 1, JSON.stringify(flow.finalState.messageDomState));
    assert.ok(flow.finalState.messageDomState.statusBoards >= 1, JSON.stringify(flow.finalState.messageDomState));
    assert.ok(flow.finalState.messageDomState.thinkingBlocks >= 1, JSON.stringify(flow.finalState.messageDomState));
    assert.ok(flow.finalState.messageDomState.codeBlocks >= 1, JSON.stringify(flow.finalState.messageDomState));
    assert.ok(flow.finalState.messageDomState.tables >= 1, JSON.stringify(flow.finalState.messageDomState));
    assert.match(flow.finalState.lastText, /Mock host adapter handled|library provided the visible chat workspace/);
  } finally {
    await page?.close?.();
    await closeChromeSession(chromeSession);
    await server.close();
  }
});

// This is intentionally two independent esbuild graphs. It reproduces the
// package-consumer boundary where a main bundle owns the chat element registry
// before a later Show chunk is fetched and evaluated.
test('show-chat reuses pre-registered chat elements across independent browser bundles', { timeout: BROWSER_SMOKE_TIMEOUT_MS }, async () => {
  const chromePath = findChrome();
  assertBrowserSmokeRuntime();

  const fixtureRoot = await mkdtemp(path.join(tmpdir(), 'symbiote-ui-show-chat-two-bundle-'));
  const tags = [
    'panel-layout',
    'chat-workspace',
    'chat-sidebar-shell',
    'chat-sidebar-item',
    'chat-sidebar-sub-item',
    'chat-transcript',
    'chat-message-item',
    'chat-composer',
    'sn-button',
    'cell-bg',
  ];
  const buildOptions = {
    bundle: true,
    format: 'esm',
    platform: 'browser',
    logLevel: 'silent',
  };
  await build({
    ...buildOptions,
    stdin: {
      contents: `
        import 'symbiote-ui/chat/workspace';
        import 'symbiote-ui/layout/panel-layout';
        const tags = ${JSON.stringify(tags)};
        window.__mainConstructors = Object.fromEntries(tags.map((tag) => [tag, customElements.get(tag)]));
        const workspace = document.createElement('chat-workspace');
        workspace.id = 'main-workspace';
        document.body.append(workspace);
        workspace.setMessages([{ role: 'agent', text: 'Main bundle ready' }]);
      `,
      resolveDir: browserPackageConsumerRoot,
      sourcefile: 'show-chat-main-entry.js',
    },
    outfile: path.join(fixtureRoot, 'main.js'),
  });
  await build({
    ...buildOptions,
    stdin: {
      contents: `
        import Symbiote, { html } from '@symbiotejs/symbiote';
        class MainAutoTagOwner extends Symbiote {
          init$ = { one: [], two: [], three: [], four: [], five: [], six: [] };
        }
        MainAutoTagOwner.template = html\`
          <div itemize="one"></div><div itemize="two"></div><div itemize="three"></div>
          <div itemize="four"></div><div itemize="five"></div><div itemize="six"></div>
        \`;
        MainAutoTagOwner.reg('main-auto-tag-owner');
        document.body.append(document.createElement('main-auto-tag-owner'));
        window.__mainAutoTags = Array.from({ length: 6 }, (_, index) => Boolean(customElements.get(\`sym-\${index + 1}\`)));
      `,
      resolveDir: browserPackageConsumerRoot,
      sourcefile: 'show-chat-main-auto-tags-entry.js',
    },
    outfile: path.join(fixtureRoot, 'main-auto-tags.js'),
  });
  await build({
    ...buildOptions,
    stdin: {
      contents: `
        import * as showChat from 'symbiote-ui/chat/show-chat';
        window.__showChatModule = showChat;
      `,
      resolveDir: browserPackageConsumerRoot,
      sourcefile: 'show-chat-lazy-entry.js',
    },
    outfile: path.join(fixtureRoot, 'show-chat.js'),
  });
  await copyFile(path.join(browserPackageRoot, 'icons', 'material-symbols.css'), path.join(fixtureRoot, 'material-symbols.css'));
  await copyFile(path.join(browserPackageRoot, 'icons', 'material-symbols-outlined-400.ttf'), path.join(fixtureRoot, 'material-symbols-outlined-400.ttf'));
  await writeFile(path.join(fixtureRoot, 'index.html'), `<!doctype html>
    <html>
      <body>
        <script type="module">
          const warnings = [];
          const errors = [];
          const originalWarn = console.warn.bind(console);
          console.warn = (...args) => {
            warnings.push(args.map(String).join(' '));
            originalWarn(...args);
          };
          addEventListener('error', (event) => errors.push(event.error?.stack || event.message));
          addEventListener('unhandledrejection', (event) => errors.push(event.reason?.stack || String(event.reason)));

          try {
            await import('./main.js');
            await import('./show-chat.js');
            const shell = document.createElement('agent-dock-shell');
            shell.style.cssText = 'inline-size:100%;block-size:720px';
            const main = document.createElement('panel-layout');
            main.setAttribute('slot', 'main');
            shell.append(main);
            document.body.append(shell);
            await new Promise((resolve) => setTimeout(resolve, 100));
            const mountedChat = shell.getChat();
            mountedChat.setAgentProvider({
              async respond() {
                return { messages: [
                  { role: 'agent', parts: [{ type: 'actions', id: 'context', actions: [{ id: 'details', label: 'Details' }] }] },
                  { role: 'agent', parts: [{ type: 'embed', key: 'short' }] },
                ] };
              },
            });
            mountedChat.setShow('short', {
              controller: { index: 0, isPlaying: false, play() { this.isPlaying = true; }, toggle() {}, prev() {}, next() {}, stop() {}, preview() {} },
              timeline: { turns: [{ persona: 'guide', text: 'Two bundle narration' }] },
              autoplay: true,
            });
            await mountedChat.submit('start');
            await new Promise((resolve) => setTimeout(resolve, 250));
            window.__twoBundleResult = {
              warnings,
              errors,
              reused: Object.fromEntries(${JSON.stringify(tags)}.map((tag) => [tag, window.__mainConstructors[tag] === customElements.get(tag)])),
              mounted: Boolean(mountedChat.querySelector('chat-workspace')),
              shellMounted: Boolean(shell.querySelector('agent-show-chat')),
              transcriptItems: mountedChat.querySelectorAll('chat-message-item').length,
              embedded: Boolean(mountedChat.querySelector('.agent-show-player-region > chat-show-player')),
              playerOutsideTranscript: !mountedChat.querySelector('[data-embed-key="short"] chat-show-player'),
            };
          } catch (error) {
            errors.push(error?.stack || String(error));
            window.__twoBundleResult = { warnings, errors, reused: {}, mounted: false, transcriptItems: 0, embedded: false };
          }
        </script>
      </body>
    </html>`);
  await writeFile(path.join(fixtureRoot, 'lazy-workspace.html'), `<!doctype html>
    <html>
      <body>
        <script type="module">
          const warnings = [];
          const errors = [];
          const originalWarn = console.warn.bind(console);
          console.warn = (...args) => {
            warnings.push(args.map(String).join(' '));
            originalWarn(...args);
          };
          addEventListener('error', (event) => errors.push(event.error?.stack || event.message));
          addEventListener('unhandledrejection', (event) => errors.push(event.reason?.stack || String(event.reason)));

          try {
            await import('./main-auto-tags.js');
            await import('./show-chat.js');
            const chat = document.createElement('agent-show-chat');
            document.body.append(chat);
            const composer = chat.getWorkspace().getComposer();
            composer.setAttachedContext([{ key: 'context', title: 'Context', name: 'Context', icon: 'info' }]);
            composer.setLeadingControls([{ id: 'attach', label: 'Attach', icon: 'add' }]);
            composer.setFooterControls([{
              id: 'model',
              kind: 'select',
              label: 'Model',
              value: 'one',
              options: [{ value: 'one', label: 'One' }],
              details: {
                title: 'Usage',
                segments: [{ label: 'Used', value: 0.5 }],
                rowsExpanded: true,
                rows: [{ label: 'Tokens', value: '10' }],
                usageTitle: 'Plan',
                usageExpanded: true,
                usageRows: [{ label: 'Daily', value: '10%', progress: 0.1 }],
              },
            }]);
            composer.toggleFooterDetails('model');
            await new Promise((resolve) => setTimeout(resolve, 250));
            const itemTags = [
              'chat-composer-context-item',
              'chat-composer-leading-control-item',
              'chat-composer-footer-control-item',
              'chat-composer-option-item',
              'chat-composer-detail-segment-item',
              'chat-composer-detail-row-item',
              'chat-composer-usage-row-item',
            ];
            window.__lazyWorkspaceResult = {
              warnings,
              errors,
              mainAutoTags: window.__mainAutoTags,
              mounted: Boolean(chat.querySelector('chat-workspace')),
              composerItems: Object.fromEntries(itemTags.map((tag) => [tag, composer.querySelectorAll(tag).length])),
            };
          } catch (error) {
            errors.push(error?.stack || String(error));
            window.__lazyWorkspaceResult = { warnings, errors, mainAutoTags: window.__mainAutoTags || [], mounted: false, composerItems: {} };
          }
        </script>
      </body>
    </html>`);

  const server = await createStaticServer(fixtureRoot);
  let chromeSession;
  let page;
  try {
    chromeSession = await launchChromeSession(chromePath, 'show chat two bundle smoke');
    page = await withTimeout(
      openPage(chromeSession.endpoint, `${server.url}/index.html?v=show-chat-two-bundle`),
      22000,
      'show chat two bundle page open'
    );
    let evaluation = await withTimeout(page.send('Runtime.evaluate', {
      expression: `(async () => {
        while (!window.__twoBundleResult) await new Promise((resolve) => setTimeout(resolve, 25));
        return window.__twoBundleResult;
      })()`,
      awaitPromise: true,
      returnByValue: true,
    }), 15000, 'show chat two bundle Runtime.evaluate');
    if (evaluation.exceptionDetails) {
      throw new Error(evaluation.exceptionDetails.exception?.description || evaluation.exceptionDetails.text);
    }
    const result = evaluation.result.value;
    assert.deepEqual(result.errors, [], JSON.stringify(result, null, 2));
    assert.deepEqual(result.warnings.filter((warning) => warning.includes('W8')), [], JSON.stringify(result, null, 2));
    assert.deepEqual(result.reused, Object.fromEntries(tags.map((tag) => [tag, true])));
    assert.equal(result.mounted, true);
    assert.equal(result.shellMounted, true);
    assert.ok(result.transcriptItems >= 3, JSON.stringify(result, null, 2));
    assert.equal(result.embedded, true);
    assert.equal(result.playerOutsideTranscript, true);

    await navigatePage(page, `${server.url}/lazy-workspace.html?v=show-chat-lazy-workspace`);
    evaluation = await withTimeout(page.send('Runtime.evaluate', {
      expression: `(async () => {
        while (!window.__lazyWorkspaceResult) await new Promise((resolve) => setTimeout(resolve, 25));
        return window.__lazyWorkspaceResult;
      })()`,
      awaitPromise: true,
      returnByValue: true,
    }), 15000, 'show chat lazy workspace Runtime.evaluate');
    if (evaluation.exceptionDetails) {
      throw new Error(evaluation.exceptionDetails.exception?.description || evaluation.exceptionDetails.text);
    }
    const lazyResult = evaluation.result.value;
    assert.deepEqual(lazyResult.errors, [], JSON.stringify(lazyResult, null, 2));
    assert.deepEqual(lazyResult.warnings.filter((warning) => warning.includes('W8')), [], JSON.stringify(lazyResult, null, 2));
    assert.deepEqual(lazyResult.mainAutoTags, [true, true, true, true, true, true]);
    assert.equal(lazyResult.mounted, true);
    assert.deepEqual(lazyResult.composerItems, {
      'chat-composer-context-item': 1,
      'chat-composer-leading-control-item': 1,
      'chat-composer-footer-control-item': 1,
      'chat-composer-option-item': 1,
      'chat-composer-detail-segment-item': 1,
      'chat-composer-detail-row-item': 1,
      'chat-composer-usage-row-item': 1,
    });
  } finally {
    await page?.close?.();
    await closeChromeSession(chromeSession);
    await server.close();
    await rm(fixtureRoot, { recursive: true, force: true });
  }
});

test('aligned runtime preserves paused branch checkpoint across real WAV native seek', { timeout: BROWSER_SMOKE_TIMEOUT_MS }, async () => {
  const chromePath = findChrome();
  assertBrowserSmokeRuntime();

  const fixtureRoot = await mkdtemp(path.join(tmpdir(), 'symbiote-ui-show-aligned-wav-'));
  await build({
    bundle: true,
    format: 'esm',
    platform: 'browser',
    logLevel: 'silent',
    stdin: {
      contents: `
        import { ShowAlignedMediaRuntime, ShowAttentionController } from 'robla/player/visual';
        import { createPresenterCursor } from 'robla/player/visual';
        window.__ShowAlignedMediaRuntime = ShowAlignedMediaRuntime;
        window.__ShowAttentionController = ShowAttentionController;
        window.__createPresenterCursor = createPresenterCursor;
      `,
      resolveDir: browserPackageConsumerRoot,
      sourcefile: 'show-aligned-wav-entry.js',
    },
    outfile: path.join(fixtureRoot, 'show-aligned-wav.js'),
  });
  await writeFile(path.join(fixtureRoot, 'recognized.wav'), silentWav(3000));
  await writeFile(path.join(fixtureRoot, 'index.html'), `<!doctype html>
    <html>
      <style>
        body { margin: 0; min-height: 100vh; }
        .target { position: absolute; left: 80px; top: 80px; width: 240px; min-height: 80px; padding: 16px; }
      </style>
      <body>
        <div id="attention-target" class="target">recognized checkpoint target phrase</div>
        <script type="module">
          const warnings = [];
          const errors = [];
          let audio = null;
          let nativeEvents = [];
          let resets = [];
          let cues = [];
          let failures = [];
          let legacyControl = null;
          const originalWarn = console.warn.bind(console);
          console.warn = (...args) => {
            warnings.push(args.map(String).join(' '));
            originalWarn(...args);
          };
          addEventListener('error', (event) => errors.push(event.error?.stack || event.message));
          addEventListener('unhandledrejection', (event) => errors.push(event.reason?.stack || String(event.reason)));

          const waitFor = (predicate, label) => new Promise((resolve, reject) => {
            const started = performance.now();
            const check = () => {
              if (predicate()) return resolve();
              if (performance.now() - started > 5000) return reject(new Error(label));
              setTimeout(check, 10);
            };
            check();
          });

          try {
            await import('./show-aligned-wav.js');
            const wavResponse = await fetch('./recognized.wav');
            const audioUrl = URL.createObjectURL(await wavResponse.blob());

            const controlAudio = new Audio();
            const controlEvents = [];
            for (const type of ['abort', 'emptied', 'loadstart', 'loadedmetadata', 'loadeddata', 'seeking', 'timeupdate', 'seeked']) {
              controlAudio.addEventListener(type, () => controlEvents.push({
                type,
                currentTimeMs: Math.round(controlAudio.currentTime * 1000),
                readyState: controlAudio.readyState,
              }));
            }
            controlAudio.preload = 'auto';
            controlAudio.src = audioUrl;
            controlAudio.load();
            await new Promise((resolve) => setTimeout(resolve, 1));
            const prefetchEventCount = controlEvents.length;
            controlAudio.src = audioUrl;
            controlAudio.load();
            controlAudio.currentTime = 0.238;
            await new Promise((resolve) => setTimeout(resolve, 50));
            const eventsBeforeRuntime = controlEvents.length;
            const controlRuntime = new window.__ShowAlignedMediaRuntime({ media: controlAudio, schedule: [] });
            const legacyReturn = controlRuntime.restorePlayback({ positionMs: 238 }, { reason: 'branch-return' });
            await waitFor(() => controlAudio.readyState >= 2, 'legacy control WAV did not reach current-data readiness');
            legacyControl = {
              physicalTimeMs: Math.round(controlAudio.currentTime * 1000),
              prefetchEventCount,
              eventsBeforeRuntime,
              missedGenerationStart: controlEvents.slice(0, eventsBeforeRuntime).some((event) => (
                event.type === 'emptied' || event.type === 'loadstart'
              )),
              terminalReceiptAvailable: legacyReturn instanceof Promise,
              events: controlEvents,
            };
            controlRuntime.dispose();

            audio = new Audio();
            for (const type of [
              'abort',
              'emptied',
              'error',
              'loadstart',
              'loadedmetadata',
              'loadeddata',
              'seeking',
              'timeupdate',
              'seeked',
            ]) {
              audio.addEventListener(type, () => nativeEvents.push({
                type,
                elapsedMs: Math.round(performance.now()),
                currentTimeMs: Math.round(audio.currentTime * 1000),
                readyState: audio.readyState,
                paused: audio.paused,
                seekable: Array.from({ length: audio.seekable.length }, (_, index) => ({
                  start: audio.seekable.start(index),
                  end: audio.seekable.end(index),
                })),
              }));
            }
            const addNativeMediaListener = audio.addEventListener.bind(audio);
            let suppressedRuntimeTimeupdateListener = false;
            audio.addEventListener = (type, listener, options) => {
              if (type === 'timeupdate') {
                suppressedRuntimeTimeupdateListener = true;
                return;
              }
              addNativeMediaListener(type, listener, options);
            };
            const cursor = window.__createPresenterCursor(document);
            const attention = new window.__ShowAttentionController({
              cursor,
              resolveTarget: (id) => document.getElementById(id),
            });
            attention.present({ mode: 'marker', targetId: 'attention-target', marker: 'oval' });
            await attention.whenSettled();
            attention.present({ mode: 'frame', targetId: 'attention-target' });
            await attention.whenSettled();
            attention.present({
              mode: 'native-selection',
              targetId: 'attention-target',
              quote: 'checkpoint target',
            });
            await attention.whenSettled();
            const seededAttention = {
              markerCount: attention.snapshot.markerCount,
              transientMode: attention.snapshot.transientMode,
              selection: getSelection().toString(),
            };
            const playbackDocument = new EventTarget();
            let playbackVisibilityState = 'visible';
            Object.defineProperty(playbackDocument, 'visibilityState', {
              get: () => playbackVisibilityState,
            });

            const runtime = new window.__ShowAlignedMediaRuntime({
              media: audio,
              schedule: [
                { cueId: 'past-cursor', timeMs: 50, directive: { mode: 'cursor', targetId: 'attention-target' }, alignment: { provenance: { mediaDurationMs: 3000 } } },
                { cueId: 'past-frame', timeMs: 80, directive: { mode: 'frame', targetId: 'attention-target' }, alignment: { provenance: { mediaDurationMs: 3000 } } },
                { cueId: 'past-marker', timeMs: 110, directive: { mode: 'marker', targetId: 'attention-target', marker: 'oval' }, alignment: { provenance: { mediaDurationMs: 3000 } } },
                { cueId: 'past-selection', timeMs: 140, directive: { mode: 'native-selection', targetId: 'attention-target', quote: 'checkpoint target' }, alignment: { provenance: { mediaDurationMs: 3000 } } },
                { cueId: 'future-frame', timeMs: 280, directive: { mode: 'frame', targetId: 'attention-target' }, alignment: { provenance: { mediaDurationMs: 3000 } } },
                { cueId: 'future-clock-marker', timeMs: 2320, directive: { mode: 'marker', targetId: 'attention-target', marker: 'oval' }, alignment: { provenance: { mediaDurationMs: 3000 } } },
                { cueId: 'future-clock-status', timeMs: 2800, directive: { mode: 'cursor', targetId: 'attention-target' }, alignment: { provenance: { mediaDurationMs: 3000 } } },
                { cueId: 'future-cleanup-sentinel', timeMs: 2950, directive: { mode: 'cursor', targetId: 'attention-target' }, alignment: { provenance: { mediaDurationMs: 3000 } } },
              ],
              playbackClock: { document: playbackDocument },
              onReset: (receipt) => {
                resets.push(receipt);
                attention.clearTransient();
                attention.clearMarkers();
              },
              onCue: (receipt) => {
                cues.push(receipt);
                attention.present(receipt.cue.directive);
              },
              onSeekFailure: (receipt) => failures.push(receipt),
            });
            const operation = await runtime.loadAndRestorePlayback({
              source: audioUrl,
              positionMs: 238,
              paused: true,
              preload: 'auto',
            }, { reason: 'branch-return' });
            await new Promise((resolve) => setTimeout(resolve, 700));
            const overlay = document.querySelector('.symbiote-presenter-cursor');
            const hiddenAttention = {
              overlayVisible: overlay?.classList.contains('is-visible') || false,
              markerCount: attention.snapshot.markerCount,
              transientMode: attention.snapshot.transientMode,
              cursorOwner: attention.snapshot.cursorOwner,
              inkPathData: [...(overlay?.querySelectorAll('.pc-ink path') || [])]
                .map((path) => path.getAttribute('d') || '')
                .filter(Boolean),
              selection: getSelection().toString(),
            };
            const owned = {
              operation,
              paused: audio.paused,
              currentTimeMs: Math.round(audio.currentTime * 1000),
              reset: resets.at(-1),
              cueCount: cues.length,
              nativeEvents: [...nativeEvents],
              seededAttention,
              hiddenAttention,
            };

            window.__resumeAlignedWav = async () => {
              try {
                await runtime.resume();
                await waitFor(() => audio.currentTime >= 0.6, 'real WAV did not advance before visibility cleanup');
                playbackVisibilityState = 'hidden';
                playbackDocument.dispatchEvent(new Event('visibilitychange'));
                const hiddenClock = runtime.playbackClockState;
                playbackVisibilityState = 'visible';
                playbackDocument.dispatchEvent(new Event('visibilitychange'));
                const visibleClock = runtime.playbackClockState;
                await waitFor(
                  () => cues.filter((receipt) => receipt.cue.cueId === 'future-clock-status').length === 1,
                  'runtime playback clock did not fire synthetic 2320/2800ms cues once after explicit resume',
                );
                const beforePauseClock = runtime.playbackClockState;
                audio.pause();
                await waitFor(
                  () => runtime.playbackClockState.active === false,
                  'native pause event did not release the playback clock',
                );
                const afterPauseClock = runtime.playbackClockState;
                const resumed = {
                  futureCueCount: cues.filter((receipt) => receipt.cue.cueId === 'future-frame').length,
                  playbackClockCueCount: cues.filter((receipt) => receipt.cue.cueId === 'future-clock-marker').length,
                  playbackClockCueReason: cues.find((receipt) => receipt.cue.cueId === 'future-clock-marker')?.reason,
                  playbackClockStatusCount: cues.filter((receipt) => receipt.cue.cueId === 'future-clock-status').length,
                  playbackClockStatusReason: cues.find((receipt) => receipt.cue.cueId === 'future-clock-status')?.reason,
                  historicalCueCount: cues.filter((receipt) => receipt.cue.cueId.startsWith('past-')).length,
                  physicalTimeMs: Math.round(audio.currentTime * 1000),
                  nativeTimeupdateCount: nativeEvents.filter((event) => event.type === 'timeupdate').length,
                  suppressedRuntimeTimeupdateListener,
                  hiddenClock,
                  visibleClock,
                  beforePauseClock,
                  afterPauseClock,
                };

                const priorSeekedCount = nativeEvents.filter((event) => event.type === 'seeked').length;
                audio.currentTime = 0.4;
                await waitFor(
                  () => nativeEvents.filter((event) => event.type === 'seeked').length > priorSeekedCount,
                  'unrelated WAV seek did not complete',
                );
                const unrelated = {
                  reset: resets.at(-1),
                  nativeEvents: nativeEvents.slice(owned.nativeEvents.length),
                };
                await runtime.resume();
                const beforeDisposeClock = runtime.playbackClockState;
                runtime.dispose();
                const afterDisposeClock = runtime.playbackClockState;
                audio.pause();
                attention.dispose();
                cursor.dispose();
                URL.revokeObjectURL(audioUrl);
                window.__alignedWavResult = {
                  warnings,
                  errors,
                  failures,
                  legacyControl,
                  owned,
                  resumed,
                  unrelated,
                  disposal: { beforeDisposeClock, afterDisposeClock },
                };
              } catch (error) {
                errors.push(error?.stack || String(error));
                window.__alignedWavResult = {
                  warnings,
                  errors,
                  debug: { currentTimeMs: Math.round(audio.currentTime * 1000), nativeEvents, resets, cues },
                };
              }
            };
            window.__alignedWavOwnedReady = true;
          } catch (error) {
            errors.push(error?.stack || String(error));
            window.__alignedWavResult = {
              warnings,
              errors,
              debug: {
                currentTimeMs: Math.round(Number(audio?.currentTime || 0) * 1000),
                nativeEvents,
                resets,
                cues,
              },
            };
          }
        </script>
      </body>
    </html>`);

  const server = await createStaticServer(fixtureRoot);
  let chromeSession;
  let page;
  try {
    chromeSession = await launchChromeSession(chromePath, 'show aligned real WAV smoke');
    page = await withTimeout(
      openPage(chromeSession.endpoint, `${server.url}/index.html?v=show-aligned-real-wav`),
      22000,
      'show aligned real WAV page open'
    );
    let readyEvaluation = await withTimeout(page.send('Runtime.evaluate', {
      expression: `(async () => {
        while (!window.__alignedWavOwnedReady && !window.__alignedWavResult) {
          await new Promise((resolve) => setTimeout(resolve, 25));
        }
        return window.__alignedWavResult ? 'failed' : 'ready';
      })()`,
      awaitPromise: true,
      returnByValue: true,
    }), 15000, 'show aligned real WAV owned readiness');
    if (readyEvaluation.exceptionDetails) {
      throw new Error(readyEvaluation.exceptionDetails.exception?.description || readyEvaluation.exceptionDetails.text);
    }
    if (readyEvaluation.result.value === 'ready') {
      let resumeEvaluation = await withTimeout(page.send('Runtime.evaluate', {
        expression: 'window.__resumeAlignedWav()',
        userGesture: true,
        awaitPromise: true,
        returnByValue: true,
      }), 15000, 'show aligned real WAV user-activated resume');
      if (resumeEvaluation.exceptionDetails) {
        throw new Error(resumeEvaluation.exceptionDetails.exception?.description || resumeEvaluation.exceptionDetails.text);
      }
    }
    let evaluation = await withTimeout(page.send('Runtime.evaluate', {
      expression: 'window.__alignedWavResult',
      returnByValue: true,
    }), 5000, 'show aligned real WAV result');
    if (evaluation.exceptionDetails) {
      throw new Error(evaluation.exceptionDetails.exception?.description || evaluation.exceptionDetails.text);
    }
    const result = evaluation.result.value;
    assert.deepEqual(result.errors, [], JSON.stringify(result, null, 2));
    assert.deepEqual(result.warnings.filter((warning) => warning.includes('W8')), [], JSON.stringify(result, null, 2));
    assert.equal(result.legacyControl.missedGenerationStart, true, JSON.stringify(result, null, 2));
    assert.equal(result.legacyControl.terminalReceiptAvailable, false, JSON.stringify(result, null, 2));
    assert.ok(result.legacyControl.eventsBeforeRuntime > result.legacyControl.prefetchEventCount, JSON.stringify(result, null, 2));
    assert.equal(result.owned.paused, true, JSON.stringify(result, null, 2));
    assert.deepEqual(result.owned.operation, {
      status: 'completed',
      reason: 'branch-return',
      terminalReason: 'completed',
      operationId: 1,
      requestedMs: 238,
      observedMs: 238,
      phase: 'completed',
      source: result.owned.operation.source,
      generation: 1,
    }, JSON.stringify(result, null, 2));
    assert.deepEqual(
      result.owned.reset,
      { reason: 'branch-return', mediaTimeMs: 238 },
      JSON.stringify(result, null, 2),
    );
    assert.equal(result.owned.cueCount, 0, JSON.stringify(result, null, 2));
    assert.ok(Math.abs(result.owned.currentTimeMs - 238) <= 25, JSON.stringify(result, null, 2));
    assert.ok(result.owned.nativeEvents.some((event) => event.type === 'loadedmetadata'), JSON.stringify(result, null, 2));
    assert.ok(result.owned.nativeEvents.some((event) => event.type === 'loadeddata'), JSON.stringify(result, null, 2));
    assert.ok(result.owned.nativeEvents.some((event) => (
      event.type === 'seeked' && Math.abs(event.currentTimeMs - 238) <= 25
    )), JSON.stringify(result, null, 2));
    assert.equal(result.owned.seededAttention.markerCount, 1, JSON.stringify(result, null, 2));
    assert.equal(result.owned.seededAttention.transientMode, 'native-selection', JSON.stringify(result, null, 2));
    assert.match(result.owned.seededAttention.selection, /checkpoint target/);
    assert.deepEqual(result.owned.hiddenAttention, {
      overlayVisible: false,
      markerCount: 0,
      transientMode: '',
      cursorOwner: '',
      inkPathData: [],
      selection: '',
    });
    assert.deepEqual(result.failures, [], JSON.stringify(result, null, 2));
    assert.equal(result.resumed.futureCueCount, 1, JSON.stringify(result, null, 2));
    assert.equal(result.resumed.playbackClockCueCount, 1, JSON.stringify(result, null, 2));
    assert.equal(result.resumed.playbackClockCueReason, 'playback-clock', JSON.stringify(result, null, 2));
    assert.equal(result.resumed.playbackClockStatusCount, 1, JSON.stringify(result, null, 2));
    assert.equal(result.resumed.playbackClockStatusReason, 'playback-clock', JSON.stringify(result, null, 2));
    assert.equal(result.resumed.historicalCueCount, 0, JSON.stringify(result, null, 2));
    assert.ok(result.resumed.physicalTimeMs >= 2800, JSON.stringify(result, null, 2));
    assert.ok(result.resumed.nativeTimeupdateCount > 0, JSON.stringify(result, null, 2));
    assert.equal(result.resumed.suppressedRuntimeTimeupdateListener, true, JSON.stringify(result, null, 2));
    assert.deepEqual(result.resumed.hiddenClock, { active: false, intervalMs: 250, pendingCueCount: 3 });
    assert.deepEqual(result.resumed.visibleClock, { active: true, intervalMs: 250, pendingCueCount: 3 });
    assert.deepEqual(result.resumed.beforePauseClock, { active: true, intervalMs: 250, pendingCueCount: 1 });
    assert.deepEqual(result.resumed.afterPauseClock, { active: false, intervalMs: 250, pendingCueCount: 1 });
    assert.deepEqual(result.disposal.beforeDisposeClock, { active: true, intervalMs: 250, pendingCueCount: 3 });
    assert.deepEqual(result.disposal.afterDisposeClock, { active: false, intervalMs: 250, pendingCueCount: 8 });
    assert.deepEqual(
      result.unrelated.reset,
      { reason: 'seeked', mediaTimeMs: 400 },
      JSON.stringify(result, null, 2),
    );
  } finally {
    await page?.close?.();
    await closeChromeSession(chromeSession);
    await server.close();
    await rm(fixtureRoot, { recursive: true, force: true });
  }
});

test('drawer evidence captures the mirror matrix in real pixels', { timeout: BROWSER_SMOKE_TIMEOUT_MS }, async () => {
  const evidenceRoot = process.env.SYMBIOTE_UI_DRAWER_EVIDENCE_DIR;
  if (!evidenceRoot) {
    // Evidence is opt-in: the normal suite must not write files.
    return;
  }
  const chromePath = findChrome();
  assertBrowserSmokeRuntime();
  const root = path.resolve(process.env.SYMBIOTE_UI_DRAWER_EVIDENCE_DIR);
  await mkdir(root, { recursive: true });

  const server = await createStaticServer();
  let chromeSession;
  let page;
  const evaluate = async (expression) => {
    const result = await withTimeout(
      page.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }),
      10000,
      'drawer evidence evaluate'
    );
    if (result.result?.exceptionDetails) {
      throw new Error(`evaluate failed: ${JSON.stringify(result.result.exceptionDetails).slice(0, 300)}`);
    }
    return result.result?.value;
  };
  // Readiness is observed component state, never a sleep.
  const waitForLab = async (label) => {
    for (let i = 0; i < 200; i += 1) {
      if (await evaluate(`Boolean(window.__lab?.ready?.())`)) return true;
      await delay(100);
    }
    assert.fail(`drawer size lab never became ready: ${label}`);
  };
  const captured = [];
  const capture = async (name, { expectWidth = null, expectHeight = null } = {}) => {
    const result = await page.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    const data = Buffer.from(result.data, 'base64');
    assert.equal(data.subarray(1, 4).toString('ascii'), 'PNG', `${name} screenshot is a PNG`);
    const image = readScreenshotSamples(data);
    assert.ok(image.width > 0 && image.height > 0, `${name} screenshot has rendered dimensions`);
    if (expectWidth) assert.equal(image.width, expectWidth, `${name} screenshot width matches the matrix`);
    if (expectHeight) assert.equal(image.height, expectHeight, `${name} screenshot height matches the matrix`);
    // A blank or half-rendered surface collapses to a handful of colours.
    assert.ok(image.distinctColors > 12,
      `${name} shows a real render (distinct colours: ${image.distinctColors})`);
    await writeFile(path.join(root, `${name}.png`), data);
    captured.push({ name, image });
    return { ...image, imageHeight: image.height };
  };

  try {
    chromeSession = await launchChromeSession(chromePath, 'drawer evidence');
    page = await openPage(chromeSession.endpoint, `${server.url}/demo/drawer-size-lab.html?v=drawer-evidence`);

    for (const width of [320, 390, 430]) {
      await page.send('Emulation.setTouchEmulationEnabled', { enabled: true });
      await setPageViewport(page, { width, height: 844, mobile: true });
      await waitForPredicate(evaluate, `window.__lab.drawerMode()`, `drawer mode at ${width}px`);
      await waitForLab(`matrix mount ${width}px`);

      await capture(`matrix-${width}-closed-rails`, { expectWidth: width, expectHeight: 844 });

      await evaluate(`window.__lab.openDrawer('start')`);
      await waitForPredicate(evaluate, `window.__lab.layout.hasAttribute('drawer-start-open')`, `start open ${width}`);
      const startGeometry = await waitForStableGeometry(evaluate,
        `(() => { const r = window.__lab.headerReport('start')?.node?.getBoundingClientRect?.(); return r ? [r.left, r.width] : null; })()`,
        `start panel settled ${width}`);
      const startShot = await capture(`matrix-${width}-start-open`, { expectWidth: width, expectHeight: 844 });
      // The picture has to show the panel, not just measure it: the panel
      // column and the primary surface column differ in colour, and the panel
      // edge sits where the measured geometry says it does.
      // The picture has to show the panel, not just measure it. A single row
      // can be a divider or a gap, and two neighbouring columns can share a
      // background in this theme, so the check compares whole columns over the
      // height: the panel centre and the surface behind it must differ over a
      // real share of the rows. A blank or unrendered capture fails it.
      const columnDiffers = (shot, x, otherX) => {
        let differing = 0;
        let sampled = 0;
        for (let y = 20; y < shot.imageHeight - 20; y += Math.max(12, Math.floor(shot.imageHeight / 24))) {
          sampled += 1;
          if (shot.sample(x, y).rgb.join() !== shot.sample(otherX, y).rgb.join()) differing += 1;
        }
        return { differing, sampled };
      };
      const panelX = Math.round(startGeometry[0] + startGeometry[1] / 2);
      const primaryX = width - 3;
      const centreProfile = columnDiffers(startShot, panelX, primaryX);
      assert.ok(centreProfile.differing / centreProfile.sampled > 0.25,
        `the start panel is visible at ${width}px (${JSON.stringify(centreProfile)})`);
      await evaluate(`window.__lab.closeDrawer('start')`);
      await evaluate(`window.__lab.openDrawer('end')`);
      await waitForPredicate(evaluate, `window.__lab.layout.hasAttribute('drawer-end-open')`, `end open ${width}`);
      const endGeometry = await waitForStableGeometry(evaluate,
        `(() => { const r = window.__lab.headerReport('end')?.node?.getBoundingClientRect?.(); return r ? [r.left, r.width] : null; })()`,
        `end panel settled ${width}`);
      const endShot = await capture(`matrix-${width}-end-open`, { expectWidth: width, expectHeight: 844 });
      const endPanelX = Math.round(endGeometry[0] + endGeometry[1] / 2);
      const endProfile = columnDiffers(endShot, endPanelX, 3);
      assert.ok(endProfile.differing / endProfile.sampled > 0.25,
        `the end panel is visible at ${width}px (${JSON.stringify(endProfile)})`);
      await evaluate(`window.__lab.closeDrawer('end')`);
    }

    // Rotation: the same open drawer across the breakpoint, and the released
    // desktop projection it becomes.
    await evaluate(`window.__lab.openDrawer('start')`);
    await setPageViewport(page, { width: 844, height: 390, mobile: false });
    await waitForPredicate(evaluate, `!window.__lab.layout.hasAttribute('drawer-mode-active')`,
      'desktop projection after rotation');
    await capture('rotation-844x390-desktop-projection', { expectWidth: 844, expectHeight: 390 });
    await setPageViewport(page, { width: 390, height: 844, mobile: true });
    await waitForPredicate(evaluate, `window.__lab.layout.hasAttribute('drawer-start-open')`,
      'drawer restored after rotating back');
    await capture('rotation-390x844-restored-modal', { expectWidth: 390, expectHeight: 844 });
    await evaluate(`window.__lab.closeDrawer('start')`);

    // Real notch and indicator insets, emulated at the platform level.
    await page.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 47, left: 44, bottom: 34, right: 44 } });
    await evaluate(`window.__lab.openDrawer('start')`);
    await waitForStableGeometry(evaluate,
      `(() => { const r = window.__lab.headerReport('start')?.node?.getBoundingClientRect?.(); return r ? [r.left, r.width] : null; })()`,
      'start panel settled with insets');
    await capture('safe-area-390x844-start-open', { expectWidth: 390, expectHeight: 844 });
    await evaluate(`window.__lab.closeDrawer('start')`);
    await page.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 0, left: 0, bottom: 0, right: 0 } });

    // Keyboard focus inside the modal drawer, so focus ownership is visible
    // and not only asserted.
    await evaluate(`window.__lab.openDrawer('start')`);
    await waitForStableGeometry(evaluate,
      `(() => { const r = window.__lab.headerReport('start')?.node?.getBoundingClientRect?.(); return r ? [r.left, r.width] : null; })()`,
      'start panel settled for focus');
    await evaluate(`(() => {
      const panel = document.querySelector('layout-node[mobile-dock="start"][drawer-active-panel]');
      const focusable = panel?.querySelector?.('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])');
      focusable?.focus?.();
      return document.activeElement?.tagName ?? null;
    })()`);
    await capture('focus-390x844-inside-modal', { expectWidth: 390, expectHeight: 844 });
    await evaluate(`window.__lab.closeDrawer('start')`);

    // 3 widths x (closed, start open, end open) + rotation pair + safe area
    // + focus. Every state the matrix claims has a pixel behind it.
    assert.equal(captured.length, 13, `evidence captured: ${captured.map((entry) => entry.name).join(', ')}`);
  } finally {
    if (page) await page.close().catch(() => {});
    if (chromeSession) await closeChromeSession(chromeSession);
    await server.close();
  }
});

test('agent dock and compact Show player keep reference desktop/mobile geometry', { timeout: BROWSER_SMOKE_TIMEOUT_MS }, async () => {
  const chromePath = findChrome();
  assertBrowserSmokeRuntime();

  const fixtureRoot = await mkdtemp(path.join(tmpdir(), 'symbiote-ui-show-chat-visual-'));
  const evidenceRoot = process.env.SYMBIOTE_UI_SHOW_VISUAL_EVIDENCE_DIR
    ? path.resolve(process.env.SYMBIOTE_UI_SHOW_VISUAL_EVIDENCE_DIR)
    : path.join(fixtureRoot, 'evidence');
  await mkdir(evidenceRoot, { recursive: true });

  await build({
    bundle: true,
    format: 'esm',
    platform: 'browser',
    logLevel: 'silent',
    stdin: {
      contents: `
        import 'symbiote-ui/chat/show-chat';
        import { ShowActionLifecycle } from 'robla/player/visual';
        import * as LayoutTree from 'symbiote-ui/layout/LayoutTree';
        window.ShowActionLifecycle = ShowActionLifecycle;
        window.LayoutTree = LayoutTree;
      `,
      resolveDir: browserPackageConsumerRoot,
      sourcefile: 'show-chat-visual-entry.js',
    },
    outfile: path.join(fixtureRoot, 'show-chat.js'),
  });
  await copyFile(path.join(browserPackageRoot, 'icons', 'material-symbols.css'), path.join(fixtureRoot, 'material-symbols.css'));
  await copyFile(path.join(browserPackageRoot, 'icons', 'material-symbols-outlined-400.ttf'), path.join(fixtureRoot, 'material-symbols-outlined-400.ttf'));

  await writeFile(path.join(fixtureRoot, 'index.html'), `<!doctype html>
    <html>
      <head>
        <meta name="viewport" content="width=device-width,initial-scale=1">
        <style>
          :root {
            --sn-font: Inter, system-ui, sans-serif;
            --sn-text: #1d2025; --sn-text-dim: #68707c;
            --sn-panel-bg: #fff; --sn-node-bg: #f4f6f8; --sn-node-hover: #e8f1ff;
            --sn-node-selected: #0f62fe; --sn-node-border: #d6dae0; --sn-node-border-width: 1px;
            --sn-layout-gap-bg: #d6dae0; --sn-sys-surface-sunken: #eef1f4;
            --sn-space-xs: 4px; --sn-space-sm: 8px; --sn-space-md: 12px; --sn-space-xl: 24px;
            --sn-node-radius: 8px; --sn-button-font-weight: 600;
            --sn-shadow-md: 0 4px 16px rgba(0,0,0,.14); --sn-shadow-lg: 0 12px 32px rgba(0,0,0,.2);
          }
          * { box-sizing: border-box; }
          html, body { margin: 0; width: 100%; height: 100%; overflow: hidden; }
          body { font: 14px/1.35 var(--sn-font); }
          agent-dock-shell { width: 100vw; height: 100vh; }
          .visual-main { position: relative; width: 100%; height: 100%; overflow: hidden; background: linear-gradient(135deg,#f7f9fb,#e5eaf0); }
          .visual-main-grid { position:absolute; inset:24px; border:1px solid #c9d0d8; border-radius:12px; background:#fff; }
          .presenter-reserve { position:absolute; inset:15% 12% 16% 10%; border:2px dashed #0f62fe; border-radius:20px; color:#0f62fe; display:grid; place-items:center; }
          .consumer-local-overlay { position:absolute; inset:0; z-index:12000; background:rgb(255,0,255); pointer-events:auto; }
          .consumer-global-modal { position:fixed; inset:0; z-index:20000; background:rgb(0,255,255); pointer-events:auto; }
        </style>
      </head>
      <body>
        <script type="module">
          const warnings = [];
          const originalWarn = console.warn.bind(console);
          console.warn = (...args) => { warnings.push(args.map(String).join(' ')); originalWarn(...args); };
          await import('./show-chat.js');
          const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
          const main = document.createElement('panel-layout');
          main.className = 'visual-main';
          main.setAttribute('slot', 'main');
          main.setAttribute('responsive-mode', 'swipe');
          main.setAttribute('responsive-breakpoint', '760');
          document.body.append(main);
          await frame();
          await frame();
          main.$.panelChrome = false;
          main.registerPanelType('visual-grid', {
            title: 'Workspace',
            icon: 'dashboard',
            component: 'section',
            attributes: { class: 'visual-main-grid' },
            behavior: { collapse: 'never', responsiveMode: 'swipe', responsiveBreakpoint: 760, mobileDock: 'primary' },
          });
          main.registerPanelType('visual-detail', {
            title: 'Details',
            icon: 'info',
            component: 'aside',
            attributes: { class: 'visual-detail' },
            behavior: { collapse: 'manual', responsiveMode: 'swipe', responsiveBreakpoint: 760, mobileDock: 'end' },
          });
          main.setLayout(window.LayoutTree.createSplit(
            'horizontal',
            window.LayoutTree.createPanel('visual-grid', {}, { collapse: 'never', responsiveMode: 'swipe', responsiveBreakpoint: 760, mobileDock: 'primary', importance: 100 }),
            window.LayoutTree.createPanel('visual-detail', {}, { collapse: 'manual', responsiveMode: 'swipe', responsiveBreakpoint: 760, mobileDock: 'end', importance: 20 }),
            0.78,
            { collapse: 'never', responsiveMode: 'swipe', responsiveBreakpoint: 760, mobileDock: 'auto' },
          ));
          for (let attempt = 0; attempt < 12; attempt += 1) {
            const panels = [...main.querySelectorAll('layout-node[node-type="panel"]')];
            if (panels.length === 2 && panels.every((node) => node.$.nodeId)) break;
            await frame();
          }
          const readyPanels = [...main.querySelectorAll('layout-node[node-type="panel"]')];
          if (readyPanels.length !== 2 || readyPanels.some((node) => !node.$.nodeId)) {
            throw new Error('nested panel-layout did not reach the already-connected fixture precondition');
          }
          const mainGrid = main.querySelector('.visual-main-grid');
          mainGrid.innerHTML = '<div class="presenter-reserve">Presenter overlay reserve</div><div class="consumer-local-overlay">Consumer local overlay</div>';
          const shell = document.createElement('agent-dock-shell');
          shell.append(main);
          shell.setMessages([
            { role: 'user', parts: [{ type: 'text', text: 'Show the overview' }] },
            ...Array.from({ length: 14 }, (_, index) => ({ role: 'agent', parts: [{ type: 'text', text: 'History row ' + (index + 1) + ' remains in the transcript while the player stays fixed.' }] })),
            { role: 'agent', parts: [{ type: 'embed', key: 'overview' }] },
          ]);
          shell.setShow('overview', {
            title: 'Guided overview',
            autoplay: true,
            state: {
              index: 1,
              caption: { speaker: 'Guide', text: 'The current step follows recognized narration.', words: [{text:'The'},{text:'current'},{text:'step'},{text:'follows'},{text:'recognized'},{text:'narration.'}], activeWordIndex: 3 },
              tts: { label: 'Speech', text: 'Aligned player-owned speech block', status: 'playing' },
            },
            timeline: { turns: [
              { persona: 'Guide', text: 'Open the product workspace and preserve the canvas.' },
              { persona: 'Guide', text: 'Follow the current narration while contextual cards remain usable.' },
              { persona: 'Agent', text: 'Continue autonomously to the next short scene.' },
            ] },
            controller: { index: 1, isPlaying: false, play() { this.isPlaying = true; this.onStateChange?.('playing'); }, toggle() { this.isPlaying = !this.isPlaying; this.onStateChange?.(this.isPlaying ? 'playing' : 'paused'); }, prev() {}, next() {}, stop() { this.isPlaying = false; }, preview() {} },
            videoController: {
              openDetail() { window.__videoActivations = [...(window.__videoActivations || []), 'openDetail']; },
              preview() { window.__videoActivations = [...(window.__videoActivations || []), 'preview']; },
            },
            videoControls: [
              { id: 'detail-video', label: 'Open video', action: 'openDetail', semantics: 'detail' },
              { id: 'short-pointer', label: 'Preview only', action: 'preview', semantics: 'pointer-only' },
            ],
          });
          document.body.append(shell);
          const modal = document.createElement('div');
          modal.className = 'consumer-global-modal';
          modal.hidden = true;
          modal.textContent = 'Consumer global modal';
          document.body.append(modal);
          await new Promise((resolve) => setTimeout(resolve, 500));
          window.__visualReady = true;
          window.__visualWarnings = warnings;
        </script>
      </body>
    </html>`);

  const server = await createStaticServer(fixtureRoot);
  let chromeSession;
  let page;
  const capture = async (name) => {
    const result = await page.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    const data = Buffer.from(result.data, 'base64');
    assert.equal(data.subarray(1, 4).toString('ascii'), 'PNG', `${name} screenshot is a PNG`);
    assert.ok(data.readUInt32BE(16) > 0 && data.readUInt32BE(20) > 0, `${name} screenshot has rendered dimensions`);
    await writeFile(path.join(evidenceRoot, `${name}.png`), data);
  };
  const capturePixel = async (x, y) => {
    const result = await page.send('Page.captureScreenshot', {
      format: 'png',
      fromSurface: true,
      clip: { x, y, width: 1, height: 1, scale: 1 },
    });
    return readSinglePixelPng(Buffer.from(result.data, 'base64'));
  };
  const measure = async () => {
    const evaluation = await page.send('Runtime.evaluate', {
      expression: `(() => {
        const shell = document.querySelector('agent-dock-shell');
        const layout = shell.ref.layout;
        const chat = shell.getChat();
        const dock = chat.closest('layout-node');
        const mainSurface = shell.querySelector('.visual-main');
        const main = mainSurface.closest('layout-node');
        const innerPanel = [...mainSurface.querySelectorAll('layout-node[node-type="panel"]')]
          .find((node) => node.$.panelType === 'visual-grid');
        const player = shell.querySelector('chat-show-player');
        const playerRegion = shell.querySelector('.agent-show-player-region');
        const transcript = shell.querySelector('chat-transcript');
        const reveal = dock.querySelector('.collapse-btn');
        const localOverlay = shell.querySelector('.consumer-local-overlay');
        const globalModal = document.querySelector('.consumer-global-modal');
        const rect = (el) => { const r = el.getBoundingClientRect(); return { x:r.x, y:r.y, width:r.width, height:r.height, right:r.right, bottom:r.bottom }; };
        const dockRect = dock.getBoundingClientRect();
        const dockPoint = { x: Math.floor(dockRect.left + dockRect.width / 2), y: Math.floor(dockRect.top + dockRect.height / 2) };
        const dockHit = document.elementFromPoint(dockPoint.x, dockPoint.y);
        const revealRect = reveal.getBoundingClientRect();
        const revealPoint = { x: Math.floor(revealRect.left + revealRect.width / 2), y: Math.floor(revealRect.top + revealRect.height / 2) };
        const revealHit = revealRect.width ? document.elementFromPoint(revealPoint.x, revealPoint.y) : null;
        return {
          viewport: { width: innerWidth, height: innerHeight },
          mobile: layout.hasAttribute('drawer-mode-active'),
          drawerOpen: Boolean(layout.$.drawerEndOpen),
          open: shell.hasAttribute('open'),
          shell: rect(shell), dock: rect(dock), main: rect(main), innerLayout: rect(mainSurface), innerPanel: rect(innerPanel), chat: rect(chat), workspace: rect(chat.getWorkspace()), player: rect(player), playerRegion: rect(playerRegion),
          innerResponsive: mainSurface.hasAttribute('responsive-active'),
          innerDrawer: mainSurface.hasAttribute('drawer-mode-active'),
          innerPanels: [...mainSurface.querySelectorAll('layout-node[node-type="panel"]')].map((node) => ({
            panelType: node.$.panelType,
            nodeId: node.$.nodeId,
            rect: rect(node),
            mobileDock: node.getAttribute('mobile-dock'),
            collapsed: node.hasAttribute('collapsed'),
            display: getComputedStyle(node).display,
            position: getComputedStyle(node).position,
            inlineWidth: node.style.width,
          })),
          innerProjection: mainSurface._drawerProjection,
          workspaceStyle: { height: getComputedStyle(chat.getWorkspace()).height, minHeight: getComputedStyle(chat.getWorkspace()).minHeight },
          chatStyle: { position: getComputedStyle(chat).position, height: getComputedStyle(chat).height, rows: getComputedStyle(chat).gridTemplateRows },
          dockPoint,
          dockZ: getComputedStyle(layout).zIndex,
          localOverlayZ: getComputedStyle(localOverlay).zIndex,
          hitInDock: Boolean(dockHit && dock.contains(dockHit)),
          hitInGlobalModal: Boolean(dockHit && globalModal.contains(dockHit)),
          dockHit: dockHit?.tagName || '',
          revealZ: getComputedStyle(layout).zIndex,
          revealTopmost: Boolean(revealHit && reveal.contains(revealHit)),
          missingGlobalLayerTokens: ['--sn-layer-content', '--sn-layer-controls', '--sn-layer-overlay', '--sn-overlay-z-base']
            .every((name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() === ''),
          rows: player.querySelectorAll('.chat-show-row').length,
          ttsInsidePlayer: Boolean(player.querySelector('.chat-show-tts-text')),
          videoControls: player.querySelectorAll('.chat-show-video-control').length,
          playerOutsideTranscript: !transcript?.contains(player),
          playing: player.querySelector('[data-control="play"]').hasAttribute('aria-pressed'),
          overflow: { width: document.documentElement.scrollWidth, height: document.documentElement.scrollHeight },
          warnings: window.__visualWarnings.filter((warning) => warning.includes('W8')),
        };
      })()`,
      returnByValue: true,
    });
    if (evaluation.exceptionDetails) throw new Error(evaluation.exceptionDetails.exception?.description || evaluation.exceptionDetails.text);
    return evaluation.result.value;
  };
  const evaluatePlayerScroll = async () => {
    const evaluation = await page.send('Runtime.evaluate', {
      expression: `(() => {
        const chat = document.querySelector('agent-show-chat');
        const player = chat.querySelector('chat-show-player');
        const scroller = chat.getWorkspace().getTranscript().getScrollContainer();
        const before = player.getBoundingClientRect().top;
        scroller.scrollTop = scroller.scrollHeight;
        const after = player.getBoundingClientRect().top;
        return { before, after, scrollTop: scroller.scrollTop, scrollHeight: scroller.scrollHeight, clientHeight: scroller.clientHeight };
      })()`,
      returnByValue: true,
    });
    if (evaluation.exceptionDetails) throw new Error(evaluation.exceptionDetails.exception?.description || evaluation.exceptionDetails.text);
    return evaluation.result.value;
  };
  const evaluateHiddenPanelLifecycle = async () => {
    const evaluation = await page.send('Runtime.evaluate', {
      expression: `(async () => {
        const shell = document.querySelector('agent-dock-shell');
        const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
        const settle = async () => { for (let index = 0; index < 5; index += 1) await frame(); };
        const isOpen = () => shell.hasAttribute('open');
        const isDrawerOpen = () => Boolean(
          shell.ref.layout.hasAttribute('drawer-mode-active') && shell.ref.layout.$.drawerEndOpen
        );
        const makeLifecycle = (awaitTarget) => new window.ShowActionLifecycle({
          inspect: () => ({ open: isOpen(), mobile: shell.ref.layout.hasAttribute('drawer-mode-active') }),
          reveal: ({ inspected }) => {
            const changed = !inspected.open;
            if (changed) shell.open('show-action');
            return { changed, owner: changed ? 'show-action' : 'consumer' };
          },
          awaitTransition: settle,
          awaitTarget,
          act: ({ target }) => {
            target.dataset.showActionActed = 'true';
            return { acted: true };
          },
          restore: async ({ reveal }) => {
            if (reveal.changed) shell.close('show-action-restore');
            await settle();
            return { restored: reveal.changed };
          },
        });

        shell.close('lifecycle-setup');
        await settle();
        const completedLifecycle = makeLifecycle(() => ({ target: shell.querySelector('chat-show-player') }));
        const completed = await completedLifecycle.run({ id: 'browser-hidden-target' });
        const afterCompleted = { open: isOpen(), drawerOpen: isDrawerOpen() };

        let manualTargetEntered;
        const manualTargetReady = new Promise((resolve) => { manualTargetEntered = resolve; });
        const manualLifecycle = makeLifecycle(({ signal }) => {
          manualTargetEntered();
          return new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
        });
        const manualPending = manualLifecycle.run({ id: 'browser-manual-override' });
        await manualTargetReady;
        await settle();
        const manual = await manualLifecycle.meaningfulInteraction();
        await manualPending;
        const afterManual = { open: isOpen(), drawerOpen: isDrawerOpen() };

        shell.close('manual-cleanup');
        await settle();
        let pauseTargetEntered;
        const pauseTargetReady = new Promise((resolve) => { pauseTargetEntered = resolve; });
        const pauseLifecycle = makeLifecycle(({ signal }) => {
          pauseTargetEntered();
          return new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
        });
        const pausePending = pauseLifecycle.run({ id: 'browser-pause-cancel' });
        await pauseTargetReady;
        await settle();
        const paused = await pauseLifecycle.pause();
        await pausePending;
        const afterPause = { open: isOpen(), drawerOpen: isDrawerOpen() };

        return { completed, manual, paused, afterCompleted, afterManual, afterPause };
      })()`,
      awaitPromise: true,
      returnByValue: true,
    });
    if (evaluation.exceptionDetails) throw new Error(evaluation.exceptionDetails.exception?.description || evaluation.exceptionDetails.text);
    return evaluation.result.value;
  };

  try {
    chromeSession = await launchChromeSession(chromePath, 'agent dock visual geometry');
    page = await openPage(chromeSession.endpoint, `${server.url}/index.html?v=agent-dock-visual`);
    await setPageViewport(page, { width: 1440, height: 844 });
    await withTimeout(page.send('Runtime.evaluate', { expression: `(async()=>{while(!window.__visualReady)await new Promise(r=>setTimeout(r,25));await new Promise(r=>setTimeout(r,200));return true})()`, awaitPromise: true }), 10000, 'visual fixture ready');

    let desktop = await measure();
    assert.deepEqual(desktop.warnings, []);
    assert.equal(desktop.mobile, false);
    assert.equal(desktop.innerResponsive, false);
    assert.equal(desktop.innerDrawer, false);
    assert.ok(desktop.innerPanel.width > 0 && desktop.innerPanel.height > 0, JSON.stringify(desktop));
    assert.equal(desktop.rows, 2);
    assert.equal(desktop.ttsInsidePlayer, true);
    assert.equal(desktop.videoControls, 2);
    assert.equal(desktop.playerOutsideTranscript, true);
    assert.equal(desktop.playing, true);
    assert.equal(desktop.hitInDock, true, JSON.stringify(desktop));
    assert.equal(desktop.missingGlobalLayerTokens, true);
    assert.ok(desktop.dock.width >= 320 && desktop.dock.width <= 640, JSON.stringify(desktop));
    assert.ok(desktop.main.width >= 760, JSON.stringify(desktop));
    assert.ok(desktop.player.width <= desktop.dock.width && desktop.player.height <= 360, JSON.stringify(desktop));
    assert.ok(desktop.player.height >= 120 && desktop.player.bottom <= desktop.dock.bottom, JSON.stringify(desktop));
    assert.deepEqual(desktop.overflow, desktop.viewport);
    await capture('desktop-open-playing');

    let fixedPlayer = await evaluatePlayerScroll();
    assert.equal(fixedPlayer.before, fixedPlayer.after, JSON.stringify(fixedPlayer));
    await capture('desktop-transcript-scrolled-player-fixed');

    let videoResult = await page.send('Runtime.evaluate', {
      expression: `(() => {
        const player = document.querySelector('chat-show-player');
        player.querySelector('[data-video-control="detail-video"]').click();
        player.querySelector('[data-video-control="short-pointer"]').click();
        return window.__videoActivations || [];
      })()`,
      returnByValue: true,
    });
    assert.deepEqual(videoResult.result.value, ['openDetail'], 'pointer-only Short control never activates detail playback');

    await page.send('Runtime.evaluate', { expression: `document.querySelector('.consumer-global-modal').hidden = false` });
    await new Promise((resolve) => setTimeout(resolve, 80));
    const desktopModal = await measure();
    assert.equal(desktopModal.hitInGlobalModal, true, JSON.stringify(desktopModal));
    await page.send('Runtime.evaluate', { expression: `document.querySelector('.consumer-global-modal').hidden = true` });

    const desktopLifecycle = await evaluateHiddenPanelLifecycle();
    assert.equal(desktopLifecycle.completed.status, 'completed');
    assert.deepEqual(desktopLifecycle.completed.phases.map(({ phase, status }) => `${phase}:${status}`), [
      'inspect:completed', 'reveal:completed', 'transition:completed', 'target:completed', 'act:completed', 'restore:completed',
    ]);
    assert.deepEqual(desktopLifecycle.afterCompleted, { open: false, drawerOpen: false });
    assert.equal(desktopLifecycle.manual.status, 'cancelled');
    assert.equal(desktopLifecycle.manual.reason, 'meaningful-interaction');
    assert.deepEqual(desktopLifecycle.afterManual, { open: true, drawerOpen: false });
    assert.equal(desktopLifecycle.paused.status, 'cancelled');
    assert.equal(desktopLifecycle.paused.reason, 'pause');
    assert.deepEqual(desktopLifecycle.afterPause, { open: false, drawerOpen: false });

    await page.send('Runtime.evaluate', { expression: `document.querySelector('agent-dock-shell').close('visual-test')` });
    await new Promise((resolve) => setTimeout(resolve, 120));
    let desktopClosed = await measure();
    assert.equal(desktopClosed.open, false);
    assert.ok(desktopClosed.dock.width > 0 && desktopClosed.dock.width <= 40, JSON.stringify(desktopClosed));
    assert.ok(desktopClosed.main.width >= 1390, JSON.stringify(desktopClosed));
    assert.equal(desktopClosed.revealTopmost, true, JSON.stringify(desktopClosed));
    await capture('desktop-closed');

    await page.send('Runtime.evaluate', { expression: `document.querySelector('agent-dock-shell').open('visual-test')` });
    await setPageViewport(page, { width: 390, height: 844, mobile: true });
    const mobileReadyEvaluation = await withTimeout(page.send('Runtime.evaluate', {
      expression: `(async () => {
        const deadline = performance.now() + 4500;
        while (performance.now() < deadline) {
          const shell = document.querySelector('agent-dock-shell');
          const outerLayout = shell.ref.layout;
          const layout = document.querySelector('panel-layout.visual-main');
          const primary = [...layout.querySelectorAll('layout-node[node-type="panel"]')]
            .find((node) => node.$.panelType === 'visual-grid');
          if (
            outerLayout.hasAttribute('drawer-mode-active') &&
            outerLayout.$.drawerEndOpen &&
            layout.hasAttribute('responsive-active') &&
            layout.hasAttribute('drawer-mode-active') &&
            primary?.getBoundingClientRect().width > 0
          ) return true;
          await new Promise((resolve) => setTimeout(resolve, 25));
        }
        return false;
      })()`,
      awaitPromise: true,
      returnByValue: true,
    }), 5000, 'nested panel layout mobile readiness');
    if (!mobileReadyEvaluation.result.value) {
      assert.fail(`nested panel layout mobile readiness: ${JSON.stringify(await measure())}`);
    }
    let mobile = await measure();
    assert.equal(mobile.mobile, true);
    assert.equal(mobile.drawerOpen, true);
    assert.equal(mobile.innerResponsive, true);
    assert.equal(mobile.innerDrawer, true);
    assert.ok(mobile.innerLayout.width > 0 && mobile.innerPanel.width > 0 && mobile.innerPanel.height > 0, JSON.stringify(mobile));
    assert.equal(mobile.dockZ, '16000');
    assert.equal(mobile.localOverlayZ, '12000');
    assert.equal(mobile.hitInDock, true, JSON.stringify(mobile));
    assert.equal(mobile.missingGlobalLayerTokens, true);
    assert.equal(mobile.rows, 2);
    assert.equal(mobile.playerOutsideTranscript, true);
    assert.ok(mobile.dock.width <= 390 && mobile.dock.right <= 390, JSON.stringify(mobile));
    assert.ok(mobile.player.width <= mobile.dock.width, JSON.stringify(mobile));
    assert.ok(mobile.player.height >= 120 && mobile.player.bottom <= mobile.dock.bottom, JSON.stringify(mobile));
    assert.deepEqual(mobile.overflow, mobile.viewport);
    let mobilePixel = await capturePixel(mobile.dockPoint.x, mobile.dockPoint.y);
    assert.notDeepEqual(mobilePixel, { r: 255, g: 0, b: 255, a: 255 }, 'dock pixels replace the underlying consumer overlay');
    await capture('mobile-open-playing');

    await page.send('Runtime.evaluate', { expression: `document.querySelector('.consumer-global-modal').hidden = false` });
    await new Promise((resolve) => setTimeout(resolve, 80));
    let modalOverDock = await measure();
    assert.equal(modalOverDock.hitInGlobalModal, true, JSON.stringify(modalOverDock));
    assert.deepEqual(await capturePixel(modalOverDock.dockPoint.x, modalOverDock.dockPoint.y), { r: 0, g: 255, b: 255, a: 255 });
    await capture('mobile-modal-over-dock');
    await page.send('Runtime.evaluate', { expression: `document.querySelector('.consumer-global-modal').hidden = true` });

    const mobileLifecycle = await evaluateHiddenPanelLifecycle();
    assert.equal(mobileLifecycle.completed.status, 'completed');
    assert.deepEqual(mobileLifecycle.afterCompleted, { open: false, drawerOpen: false });
    assert.equal(mobileLifecycle.manual.status, 'cancelled');
    assert.equal(mobileLifecycle.manual.reason, 'meaningful-interaction');
    assert.deepEqual(mobileLifecycle.afterManual, { open: true, drawerOpen: true });
    assert.equal(mobileLifecycle.paused.status, 'cancelled');
    assert.equal(mobileLifecycle.paused.reason, 'pause');
    assert.deepEqual(mobileLifecycle.afterPause, { open: false, drawerOpen: false });

    await page.send('Runtime.evaluate', { expression: `document.querySelector('agent-dock-shell').close('visual-test')` });
    await new Promise((resolve) => setTimeout(resolve, 120));
    let mobileClosed = await measure();
    assert.equal(mobileClosed.open, false);
    assert.equal(mobileClosed.drawerOpen, false);
    assert.ok(mobileClosed.main.width >= 350, JSON.stringify(mobileClosed));
    assert.equal(mobileClosed.revealZ, '16000');
    assert.equal(mobileClosed.revealTopmost, true, JSON.stringify(mobileClosed));
    await capture('mobile-closed');
  } finally {
    await page?.close?.();
    await closeChromeSession(chromeSession);
    await server.close();
    await rm(fixtureRoot, { recursive: true, force: true });
  }
});

test('Show attention animates presenter frames and persistent marker ink in real browser pixels', { timeout: BROWSER_SMOKE_TIMEOUT_MS }, async () => {
  const chromePath = findChrome();
  assertBrowserSmokeRuntime();

  const fixtureRoot = await mkdtemp(path.join(tmpdir(), 'symbiote-ui-show-attention-animation-'));
  const evidenceRoot = process.env.SYMBIOTE_UI_SHOW_ANIMATION_EVIDENCE_DIR
    ? path.resolve(process.env.SYMBIOTE_UI_SHOW_ANIMATION_EVIDENCE_DIR)
    : path.join(fixtureRoot, 'evidence');
  await mkdir(evidenceRoot, { recursive: true });

  await build({
    bundle: true,
    format: 'esm',
    platform: 'browser',
    logLevel: 'silent',
    stdin: {
      contents: `
        import { ShowAttentionController } from 'robla/player/visual';
        import { createPresenterCursor } from 'robla/player/visual';
        let cursor = createPresenterCursor(document);
        window.__attentionAdmissions = [];
        window.__attentionMilestones = [];
        window.__attentionTerminals = [];
        let attention = new ShowAttentionController({
          cursor,
          resolveTarget: (id) => document.getElementById(id),
          onAdmission: (receipt) => window.__attentionAdmissions.push(receipt),
          onMilestone: (receipt) => window.__attentionMilestones.push(receipt),
          onTerminal: (receipt) => window.__attentionTerminals.push(receipt),
        });
        window.__attention = attention;
      `,
      resolveDir: repoRoot,
      sourcefile: 'show-attention-animation-entry.js',
    },
    outfile: path.join(fixtureRoot, 'show-attention-animation.js'),
  });

  await writeFile(path.join(fixtureRoot, 'index.html'), `<!doctype html>
    <html>
      <head>
        <meta name="viewport" content="width=device-width,initial-scale=1">
        <style>
          :root { --sn-sys-accent: rgb(220, 20, 60); --sn-presenter-marker: rgb(220, 20, 60); }
          ::selection { background: rgb(0, 110, 230); color: rgb(255, 255, 255); }
          * { box-sizing: border-box; }
          html, body { margin: 0; width: 100%; height: 100%; overflow: hidden; }
          body { background: rgb(240, 248, 255); }
          .target { position: absolute; background: rgb(224, 230, 236); border: 1px solid rgb(80, 90, 100); }
          #frame-target { left: 260px; top: 140px; width: 240px; height: 110px; }
          #marker-target { left: 180px; top: 320px; width: 220px; height: 90px; }
          #click-target { left: 590px; top: 120px; width: 120px; height: 72px; }
          #selection-target { left: 440px; top: 320px; width: 310px; height: 90px; padding: 18px; font: 20px/1.5 system-ui; }
        </style>
      </head>
      <body>
        <div id="frame-target" class="target"></div>
        <div id="marker-target" class="target"></div>
        <button id="click-target" class="target">Open</button>
        <p id="selection-target" class="target">Animate the exact native selection boundary.</p>
        <script type="module" src="./show-attention-animation.js"></script>
      </body>
    </html>`);

  const server = await createStaticServer(fixtureRoot);
  let chromeSession;
  let page;
  const capture = async (name) => {
    let result = await page.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    let data = Buffer.from(result.data, 'base64');
    assert.equal(data.subarray(1, 4).toString('ascii'), 'PNG');
    await writeFile(path.join(evidenceRoot, `${name}.png`), data);
  };
  const capturePixel = async (x, y) => {
    let result = await page.send('Page.captureScreenshot', {
      format: 'png',
      fromSurface: true,
      clip: { x, y, width: 1, height: 1, scale: 1 },
    });
    return readSinglePixelPng(Buffer.from(result.data, 'base64'));
  };
  const evaluate = async (expression, awaitPromise = false) => {
    let result = await page.send('Runtime.evaluate', { expression, awaitPromise, returnByValue: true });
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    }
    return result.result.value;
  };

  try {
    chromeSession = await launchChromeSession(chromePath, 'Show attention presenter animation');
    page = await openPage(chromeSession.endpoint, `${server.url}/index.html?v=show-attention-animation`);
    await setPageViewport(page, { width: 800, height: 500 });
    await withTimeout(page.send('Runtime.evaluate', {
      expression: `(async()=>{while(!window.__attention)await new Promise(r=>setTimeout(r,20));return true})()`,
      awaitPromise: true,
    }), 10000, 'Show attention fixture ready');

    let frameInitial = await evaluate(`(() => {
      let receipt = window.__attention.present({
        mode: 'frame',
        targetId: 'frame-target',
        gestureId: 'browser-frame',
        budgetMs: 550,
      });
      let marquee = document.querySelector('.pc-marquee');
      return {
        receipt,
        width: parseFloat(marquee.style.width),
        height: parseFloat(marquee.style.height),
        animating: window.__attention.snapshot.animating,
      };
    })()`);
    assert.equal(frameInitial.width || 0, 0);
    assert.equal(frameInitial.height || 0, 0);
    assert.equal(frameInitial.animating, true);
    assert.equal(frameInitial.receipt.admission.status, 'admitted');
    await capture('frame-admitted-before-first-frame');

    let frameFinal = await evaluate(`(async () => {
      let settled = await window.__attention.whenSettled();
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      let marquee = document.querySelector('.pc-marquee');
      return {
        settled,
        width: parseFloat(marquee.style.width),
        height: parseFloat(marquee.style.height),
        opacity: getComputedStyle(marquee).opacity,
        animating: window.__attention.snapshot.animating,
      };
    })()`, true);
    assert.equal(frameFinal.settled.status, 'completed');
    assert.equal(frameFinal.width, frameFinal.settled.providerReceipt.frameRect.width);
    assert.equal(frameFinal.height, frameFinal.settled.providerReceipt.frameRect.height);
    assert.ok(frameFinal.width >= 240 && frameFinal.height >= 110, JSON.stringify(frameFinal));
    assert.equal(frameFinal.opacity, '1');
    assert.equal(frameFinal.animating, false);
    let frameRect = frameFinal.settled.providerReceipt.frameRect;
    let framePixels = [];
    for (let x = Math.ceil(frameRect.left); x <= Math.floor(frameRect.right); x += 12) {
      framePixels.push(await capturePixel(x, Math.ceil(frameRect.top)));
    }
    assert.ok(framePixels.some((pixel) => (
      pixel.r < 80 && pixel.g < 80 && pixel.b < 80
    )), JSON.stringify(framePixels));
    await capture('frame-settled-visible');

    let markerInitial = await evaluate(`(() => {
      let receipt = window.__attention.present({
        mode: 'marker',
        targetId: 'marker-target',
        marker: 'oval',
        frame: { seed: 17 },
        gestureId: 'browser-marker',
        // The browser fixture draws a full oval. Its event cell must reserve
        // the path-length-derived duration of the deliberately slower ink.
        budgetMs: 1800,
      });
      return {
        receipt,
        path: document.querySelector('.pc-ink path').getAttribute('d'),
        animating: window.__attention.snapshot.animating,
      };
    })()`);
    assert.equal(markerInitial.animating, true);
    assert.ok(markerInitial.receipt.progress === 0);
    assert.equal(markerInitial.receipt.admission.status, 'admitted');
    assert.equal(markerInitial.path, '');
    await capture('marker-admitted-before-first-frame');

    let markerFinal = await evaluate(`(async () => {
      let settled = await window.__attention.whenSettled();
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return {
        settled,
        path: document.querySelector('.pc-ink path').getAttribute('d'),
        markerCount: window.__attention.snapshot.markerCount,
        animating: window.__attention.snapshot.animating,
      };
    })()`, true);
    assert.equal(markerFinal.settled.status, 'completed');
    assert.equal(markerFinal.settled.providerReceipt.progress, 1);
    assert.ok(markerFinal.path.length > 4, JSON.stringify(markerFinal));
    assert.equal(markerFinal.markerCount, 1);
    assert.equal(markerFinal.animating, false);
    let markerSamples = markerFinal.settled.providerReceipt.pathSamples;
    let markerPixels = [];
    for (let index of [0, 0.25, 0.5, 0.75, 1]) {
      let sample = markerSamples[Math.min(markerSamples.length - 1, Math.floor(index * markerSamples.length))];
      markerPixels.push(await capturePixel(Math.round(sample.x), Math.round(sample.y)));
    }
    assert.ok(markerPixels.some((pixel) => (
      pixel.r > 150 && pixel.g < 100 && pixel.b < 120
    )), JSON.stringify(markerPixels));
    await capture('marker-settled-persistent');

    let persistent = await evaluate(`(async () => {
      let before = document.querySelector('.pc-ink path').getAttribute('d');
      window.__attention.present({
        mode: 'frame',
        targetId: 'frame-target',
        gestureId: 'browser-persistent-frame',
        budgetMs: 550,
      });
      await window.__attention.whenSettled();
      return {
        before,
        after: document.querySelector('.pc-ink path').getAttribute('d'),
        markerCount: window.__attention.snapshot.markerCount,
      };
    })()`, true);
    assert.equal(persistent.after, persistent.before);
    assert.equal(persistent.markerCount, 1);
    await capture('marker-persists-with-frame');

    let clickInitial = await evaluate(`(() => {
      let receipt = window.__attention.present({
        mode: 'click',
        targetId: 'click-target',
        gestureId: 'browser-click',
        budgetMs: 500,
      });
      let halo = document.querySelector('.pc-click');
      return { receipt, transform: halo.style.transform, opacity: Number(halo.style.opacity), animating: window.__attention.snapshot.animating };
    })()`);
    assert.equal(clickInitial.animating, true);
    assert.equal(clickInitial.opacity, 0);
    await capture('click-admitted-before-first-frame');

    let clickMid = await evaluate(`(async () => {
      await new Promise((resolve) => setTimeout(resolve, 190));
      let halo = document.querySelector('.pc-click');
      let rect = halo.getBoundingClientRect();
      return {
        rect: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height },
        transform: halo.style.transform,
        opacity: Number(halo.style.opacity),
      };
    })()`, true);
    assert.ok(clickMid.rect.width > 20 && clickMid.opacity > 0, JSON.stringify(clickMid));
    let clickPixels = [];
    for (let offset of [-1, 0, 1]) {
      clickPixels.push(await capturePixel(Math.round(clickMid.rect.left + 2), Math.round((clickMid.rect.top + clickMid.rect.bottom) / 2) + offset));
    }
    assert.ok(clickPixels.some((pixel) => (
      pixel.r > 180 && pixel.r - pixel.g > 14 && pixel.b - pixel.g < 20
    )), JSON.stringify(clickPixels));
    await capture('click-ripple-expanded');
    assert.equal((await evaluate(`window.__attention.whenSettled()`, true)).status, 'completed');

    let selectionInitial = await evaluate(`(() => {
      let receipt = window.__attention.present({
        mode: 'native-selection',
        targetId: 'selection-target',
        quote: 'exact native selection',
        gestureId: 'browser-selection',
        budgetMs: 650,
      });
      return {
        receipt,
        text: document.getSelection().toString(),
        animating: window.__attention.snapshot.animating,
      };
    })()`);
    assert.equal(selectionInitial.text, '');
    assert.equal(selectionInitial.animating, true);
    assert.equal(selectionInitial.receipt.admission.status, 'admitted');

    let selectionMid = await evaluate(`(async () => {
      await new Promise((resolve) => setTimeout(resolve, 80));
      let selection = document.getSelection();
      let rect = selection.getRangeAt(0).getBoundingClientRect();
      return {
        text: selection.toString(),
        rect: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom },
      };
    })()`, true);
    assert.ok(
      selectionMid.text.length > 0 && selectionMid.text.length < 'exact native selection'.length,
      JSON.stringify(selectionMid),
    );
    let selectionPixels = [];
    for (let x = Math.ceil(selectionMid.rect.left) + 2; x < Math.floor(selectionMid.rect.right); x += 8) {
      selectionPixels.push(await capturePixel(x, Math.ceil(selectionMid.rect.top) + 2));
    }
    assert.ok(selectionPixels.some((pixel) => pixel.b > 140 && pixel.b > pixel.r * 1.4), JSON.stringify(selectionPixels));
    await capture('native-selection-progressive');

    let selectionFinal = await evaluate(`(async () => {
      let settled = await window.__attention.whenSettled();
      return {
        settled,
        text: document.getSelection().toString(),
        animating: window.__attention.snapshot.animating,
        milestones: window.__attentionMilestones.filter(
          (receipt) => receipt.admission.effect.gestureId === 'browser-selection',
        ),
      };
    })()`, true);
    assert.equal(selectionFinal.settled.status, 'completed');
    assert.equal(selectionFinal.text, 'exact native selection');
    assert.equal(selectionFinal.animating, false);
    assert.deepEqual(
      selectionFinal.milestones.map((receipt) => receipt.milestone),
      ['first-frame', 'settled'],
    );
    assert.ok(
      selectionFinal.milestones[1].observedAt.monotonicTimeMs
        - selectionFinal.milestones[0].observedAt.monotonicTimeMs <= 650,
    );
    let providerOrder = await evaluate(`({
      admissions: window.__attentionAdmissions.map((receipt) => receipt.effect.gestureId),
      milestones: window.__attentionMilestones.map((receipt) => [receipt.admission.effect.gestureId, receipt.milestone]),
      terminals: window.__attentionTerminals.map((receipt) => [receipt.admission.effect.gestureId, receipt.status]),
    })`);
    assert.equal(providerOrder.admissions.length, providerOrder.terminals.length);
    assert.ok(providerOrder.terminals.every(([, status]) => status === 'completed'));
    await capture('native-selection-settled');
  } finally {
    await page?.close?.();
    await closeChromeSession(chromeSession);
    await server.close();
    await rm(fixtureRoot, { recursive: true, force: true });
  }
});

// Browser smoke is justified here: this verifies the browser import path and
// adapter interaction surface for the optional Three renderer without making
// Three.js a package dependency.
test('three spatial graph adapter renders and drags through the browser module path', { timeout: BROWSER_SMOKE_TIMEOUT_MS }, async () => {
  const chromePath = findChrome();
  assertBrowserSmokeRuntime();

  const server = await createStaticServer();
  let chromeSession;
  let page;
  try {
    chromeSession = await launchChromeSession(chromePath, 'three spatial adapter smoke');
    page = await withTimeout(
      openPage(chromeSession.endpoint, `${server.url}/demo/cascade-theme-lab.html?v=three-spatial-adapter-smoke#spatial-xr/3d-graph`),
      22000,
      'three spatial adapter smoke page open'
    );
    const expression = String.raw`
    (async () => {
      const [{ createSpatialGraphModel }, { createThreeSpatialGraph }] = await Promise.all([
        import('/xr/spatial-graph.js'),
        import('/xr/three-spatial-graph.js')
      ]);
      const mockTHREE = {
        Group: class {
          constructor() {
            this.children = [];
            this.userData = {};
            this.position = { set: (x, y, z) => { this.x = x; this.y = y; this.z = z; } };
            this.scale = { set: (x, y, z) => { this.sx = x; this.sy = y; this.sz = z; } };
          }
          add(child) { this.children.push(child); }
          remove(child) {
            const index = this.children.indexOf(child);
            if (index >= 0) this.children.splice(index, 1);
          }
        },
        SphereGeometry: class { dispose() {} },
        RingGeometry: class { dispose() {} },
        MeshBasicMaterial: class {
          constructor(options) {
            this.hex = 0;
            this.opacity = options.opacity ?? 1;
            this.color = { setHex: (hex) => { this.hex = hex; } };
            this.color.setHex(options.color);
          }
          dispose() {}
        },
        Mesh: class {
          constructor(geometry, material) {
            this.geometry = geometry;
            this.material = material;
            this.userData = {};
            this.visible = true;
            this.position = { set: (x, y, z) => { this.x = x; this.y = y; this.z = z; } };
            this.scale = { set: (x, y, z) => { this.sx = x; this.sy = y; this.sz = z; } };
          }
        },
        Vector3: class {
          constructor(x, y, z) { this.x = x; this.y = y; this.z = z; }
        },
        BufferGeometry: class {
          constructor() {
            this.attributes = { position: {
              setXYZ: (index, x, y, z) => {
                this.points[index] = { x, y, z };
              },
              needsUpdate: false
            } };
            this.points = [];
          }
          setFromPoints(points) { this.points = points; return this; }
          dispose() {}
        },
        LineBasicMaterial: class { dispose() {} },
        Line: class {
          constructor(geometry, material) {
            this.geometry = geometry;
            this.material = material;
            this.userData = {};
          }
        }
      };
      const model = createSpatialGraphModel({
        nodes: [
          { id: 'source', label: 'Source', position: [0, 0, -5], radius: 1, draggable: true },
          { id: 'target', label: 'Target', position: [2, 0, -5], radius: 1 }
        ],
        links: [{ id: 'edge', source: 'source', target: 'target' }]
      });
      const renderer = createThreeSpatialGraph(mockTHREE, model);
      renderer.setModel({
        ...model,
        selection: { activeNodeId: 'source', focusedNodeId: 'target' }
      });
      const start = renderer.startNodeDrag({
        kind: 'ray',
        origin: [0, 0, 0],
        direction: [0, 0, -1]
      });
      const move = renderer.moveNodeDrag({
        kind: 'ray',
        origin: [0, 0, 0],
        direction: [0.2, 0, -1]
      });
      const end = renderer.endNodeDrag();
      const updated = renderer.getModel().nodes.find((node) => node.id === 'source');
      return {
        childCount: renderer.group.children.length,
        labelText: renderer.getLabelObject('source')?.userData?.text,
        selectedHex: renderer.getNodeObject('source')?.material?.hex,
        focusedAffordanceVisible: renderer.getDragAffordance('target')?.visible,
        startPhase: start?.phase,
        movePhase: move?.phase,
        endPhase: end?.phase,
        movedX: updated.position[0],
        movedZ: updated.position[2]
      };
    })()
    `;
    const evaluation = await withTimeout(page.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    }), 15000, 'three spatial adapter Runtime.evaluate');
    if (evaluation.exceptionDetails) {
      throw new Error(evaluation.exceptionDetails.text || 'Three spatial adapter evaluation failed');
    }
    const result = evaluation.result.value;

    assert.ok(result.childCount >= 7);
    assert.equal(result.labelText, 'Source');
    assert.equal(result.selectedHex, 0xff0055);
    assert.equal(result.focusedAffordanceVisible, true);
    assert.equal(result.startPhase, 'start');
    assert.equal(result.movePhase, 'move');
    assert.equal(result.endPhase, 'end');
    assert.ok(result.movedX > 0);
    assert.ok(Number.isFinite(result.movedZ));
  } finally {
    await page?.close?.();
    await closeChromeSession(chromeSession);
    await server.close();
  }
});

test('cascade lab chat composer keeps voice controls inside the input surface responsively', { timeout: BROWSER_SMOKE_TIMEOUT_MS }, async () => {
  const chromePath = findChrome();
  assertBrowserSmokeRuntime();

  const server = await createStaticServer();
  let chromeSession;
  let page;
  try {
    chromeSession = await launchChromeSession(chromePath, 'composer smoke');
    page = await withTimeout(
      openPage(chromeSession.endpoint, `${server.url}/demo/cascade-theme-lab.html?v=composer-browser-smoke#chat/conversation`),
      22000,
      'composer smoke page open'
    );
    const smokeResults = [await evaluateComposerSmoke(page), await evaluateComposerSmoke(page, 320)];
    const voiceRuntimeSmoke = await evaluateComposerVoiceRuntimeSmoke(page);

    await setPageViewport(page, { width: 390, height: 760, mobile: true });
    await navigatePage(page, `${server.url}/demo/cascade-theme-lab.html?v=composer-browser-smoke-narrow#chat/conversation`);
    smokeResults.push(await evaluateComposerSmoke(page));

    assert.equal(voiceRuntimeSmoke.error, undefined);
    assert.equal(voiceRuntimeSmoke.activeControls.inputState, 'listening');
    assert.equal(voiceRuntimeSmoke.activeControls.commandVisible, true);
    assert.equal(voiceRuntimeSmoke.activeControls.languageVisible, true);
    assert.equal(voiceRuntimeSmoke.activeControls.activeLanguage, 'RU');
    assert.ok(voiceRuntimeSmoke.activeControls.commandHints.length >= 4);
    assert.match(voiceRuntimeSmoke.activeControls.previewStatus, /Recording 00:00/);
    assert.equal(voiceRuntimeSmoke.wakeActiveControls.wakeActive, true);
    assert.equal(voiceRuntimeSmoke.wakeActiveControls.inputVisible, true);
    assert.equal(voiceRuntimeSmoke.wakeActiveControls.inputState, 'idle');
    assert.equal(voiceRuntimeSmoke.wakeActiveControls.commandVisible, true);
    assert.equal(voiceRuntimeSmoke.wakeActiveControls.languageVisible, true);
    assert.ok(['RU', 'ES', 'EN'].includes(voiceRuntimeSmoke.wakeActiveControls.activeLanguage));
    assert.equal(voiceRuntimeSmoke.wakeActiveControls.previewHidden, true);
    assert.equal(voiceRuntimeSmoke.wakeActiveControls.previewStatus, '');
    assert.equal(voiceRuntimeSmoke.wakeActiveControls.commandHints.length, 0);
    assert.equal(voiceRuntimeSmoke.wakeActiveControls.recognitionCount, 3);
    assert.match(voiceRuntimeSmoke.wakeMatched.previewStatus, /Recording 00:00|wake matched/i);
    assert.equal(voiceRuntimeSmoke.wakeMatched.inputState, 'listening');
    assert.equal(voiceRuntimeSmoke.wakeMatched.recognitionCount, 4);
    assert.equal(voiceRuntimeSmoke.wakeMatched.wakeRecognitionAborted, true);
    assert.match(voiceRuntimeSmoke.wakeDictation.previewText, /построй рабочую область/);
    assert.ok(voiceRuntimeSmoke.wakeDictation.commandHints.length >= 4);
    assert.equal(voiceRuntimeSmoke.wakeCancel.wakeActive, true);
    assert.equal(voiceRuntimeSmoke.wakeCancel.previewHidden, true);
    assert.equal(voiceRuntimeSmoke.wakeCancel.inputState, 'idle');
    assert.equal(voiceRuntimeSmoke.wakeStoppedControls.wakeActive, false);
    assert.equal(voiceRuntimeSmoke.wakeStoppedControls.commandText, '');
    assert.equal(voiceRuntimeSmoke.wakeStoppedControls.responseVisible, false);
    assert.equal(voiceRuntimeSmoke.wakeStoppedControls.commandVisible, false);
    assert.equal(voiceRuntimeSmoke.wakeStoppedControls.languageVisible, false);
    assert.equal(voiceRuntimeSmoke.wakeStoppedControls.previewHidden, true);
    const recognitionLanguages = voiceRuntimeSmoke.recognition.map((item) => item.startLang);
    assert.deepEqual(recognitionLanguages.slice(0, 2), ['ru-RU', 'es-ES']);
    assert.ok(['ru-RU', 'es-ES', 'en-US'].includes(recognitionLanguages[2]));
    assert.equal(recognitionLanguages[3], recognitionLanguages[2]);
    assert.ok(recognitionLanguages.slice(4).every((language) => language === recognitionLanguages[2]));
    assert.equal(voiceRuntimeSmoke.recognition[0].aborted, true);
    assert.equal(voiceRuntimeSmoke.recognition[1].stopped, true);
    assert.equal(voiceRuntimeSmoke.recognition[2].aborted, true);
    assert.equal(voiceRuntimeSmoke.recognition[3].aborted, true);
    assert.deepEqual(voiceRuntimeSmoke.submissions, ['Build project UI ahora']);
    assert.equal(voiceRuntimeSmoke.previewHidden, true);

    for (const smoke of smokeResults) {
      assert.equal(smoke.error, undefined);
      assert.equal(smoke.visibleBodyCount, 1);
      assert.ok(smoke.composer.width > 0);
      assert.ok(smoke.body.width > 0);
      assert.ok(smoke.textarea.width > 0);
      assert.ok(smoke.actions.width > 0);
      assert.ok(smoke.send.width > 0);
      assert.ok(smoke.chat.sidebar.width > 0);
      assert.ok(smoke.chat.transcript.width > 0);
      assert.ok(smoke.chat.messages.height > 0);
      assert.ok(smoke.chat.footer.width > 0);
      assert.ok(smoke.chat.contextBar.width > 0);
      assert.equal(smoke.actions.alignSelf, 'end');
      assert.equal(smoke.send.alignSelf, 'end');
      assert.ok(smoke.controls.length >= 5);
      const controlToken = (control) => [
        'btn-mic',
        'btn-wake-listen',
        'btn-voice-response',
        'btn-voice-command',
        'btn-voice-language',
        'btn-send',
      ].find((token) => String(control.className || '').split(/\s+/).includes(token));
      if (smoke.actions.gridRow === '1') {
        assert.deepEqual(smoke.initialControls.map(controlToken), ['btn-wake-listen', 'btn-mic', 'btn-send']);
      }
      if (smoke.actions.gridRow === '1') {
        assert.deepEqual(smoke.controls.map(controlToken), [
          'btn-wake-listen',
          'btn-voice-response',
          'btn-voice-command',
          'btn-voice-language',
          'btn-send',
        ]);
      } else {
        for (const token of ['btn-wake-listen', 'btn-voice-response', 'btn-voice-command', 'btn-voice-language', 'btn-send']) {
          assert.ok(smoke.controls.map(controlToken).includes(token));
        }
      }
      const visibleLanguageOptions = smoke.languageOptions.filter((option) => option.visible);
      assert.ok(visibleLanguageOptions.length >= 1);
      assert.equal(visibleLanguageOptions.filter((option) => option.active).length, 1);
      if (smoke.body.width <= 340) {
        assert.deepEqual(visibleLanguageOptions.map((option) => option.text), ['RU']);
      } else {
        assert.deepEqual(visibleLanguageOptions.map((option) => option.text), ['RU', 'ES', 'EN']);
      }
      assert.ok(smoke.chat.footerControls.length >= 5);
      assert.ok(smoke.chat.chips.length >= 2);
      assert.deepEqual(smoke.controls.filter((control) => !control.insideBody), []);
      assert.deepEqual(
        smoke.chat.footerControls.filter((control) => !control.insideFooter),
        [],
        JSON.stringify({ viewport: smoke.viewport, composer: smoke.composer, body: smoke.body, footer: smoke.chat.footer, controls: smoke.chat.footerControls }),
      );
      assert.deepEqual(smoke.chat.chips.filter((chip) => !chip.insideContextBar), []);
      assert.ok(smoke.chat.footer.scrollWidth <= smoke.chat.footer.clientWidth + 1);
      assert.ok(smoke.chat.contextBar.scrollWidth <= smoke.chat.contextBar.clientWidth + 1);
      assert.deepEqual(smoke.chat.chips.filter((chip) => chip.path.width > chip.box.width + 1), []);
      assert.deepEqual(smoke.chat.chips.filter((chip) => chip.path.overflow !== 'hidden'), []);
      assert.deepEqual(smoke.chat.chips.filter((chip) => chip.path.textOverflow !== 'ellipsis'), []);
      if (smoke.chat.scrollButton?.atBottom?.hasOverflow) {
        assert.equal(smoke.chat.scrollButton.atBottom.visible, false);
        assert.equal(smoke.chat.scrollButton.scrolled.visible, true);
        let transcript = smoke.chat.transcript;
        let button = smoke.chat.scrollButton.scrolled.box;
        let buttonCenter = button.y + button.height / 2;
        assert.ok(buttonCenter > transcript.y + transcript.height * 0.62, JSON.stringify({ transcript, button }));
        assert.ok(button.bottom <= transcript.bottom + 1, JSON.stringify({ transcript, button }));
      }
      if (smoke.viewport.width <= 420) {
        assert.ok(smoke.chat.panel.width <= smoke.viewport.width + 1);
        assert.ok(smoke.composer.right <= smoke.chat.panel.right + 1);
        assert.ok(smoke.chat.sidebar.width <= smoke.chat.panel.width);
        assert.ok(smoke.chat.transcript.width > 0);
        assert.ok(smoke.chat.transcript.scrollWidth <= smoke.chat.transcript.clientWidth + 1);
        assert.ok(smoke.chat.messages.scrollWidth <= smoke.chat.messages.clientWidth + 1);
      }
      const compactComposer = smoke.body.width <= 480;
      assert.equal(smoke.actions.gridRow, compactComposer ? '3' : '2');
      assert.equal(smoke.send.gridRow, smoke.actions.gridRow);
      assert.equal(smoke.actions.gridColumn, compactComposer ? '2' : '3');
      assert.equal(smoke.send.gridColumn, compactComposer ? '4' : '5');
    }
  } finally {
    await page?.close?.();
    await closeChromeSession(chromeSession);
    await server.close();
  }
});

test('node-canvas setEditorModel renders the advertised serializable WebMCP model path', { timeout: BROWSER_SMOKE_TIMEOUT_MS }, async () => {
  const chromePath = findChrome();
  assertBrowserSmokeRuntime();

  const server = await createStaticServer();
  let chromeSession;
  let page;
  try {
    chromeSession = await launchChromeSession(chromePath, 'node-canvas adapter smoke');
    page = await withTimeout(
      openPage(chromeSession.endpoint, `${server.url}/demo/cascade-theme-lab.html?v=node-canvas-model-adapter#node-studio/editable-canvas`),
      22000,
      'node-canvas adapter page open'
    );
    const expression = String.raw`
    (async () => {
      const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
      await customElements.whenDefined('node-canvas');
      await customElements.whenDefined('graph-node');
      const canvas = document.createElement('node-canvas');
      canvas.style.cssText = 'display:block;width:640px;height:360px;';
      document.body.append(canvas);
      const editor = canvas.setEditorModel({
        readonly: true,
        nodes: [
          {
            id: 'source',
            type: 'agent/source',
            name: 'Source',
            outputs: [{ name: 'out', type: 'signal', label: 'out' }]
          },
          {
            id: 'target',
            type: 'agent/target',
            name: 'Target',
            inputs: [{ name: 'in', type: 'signal', label: 'in' }]
          }
        ],
        connections: [{ id: 'c1', from: 'source', out: 'out', to: 'target', in: 'in' }],
        positions: {
          source: [32, 48],
          target: { x: 260, y: 48 }
        }
      });
      for (let index = 0; index < 8; index += 1) await frame();
      const nodes = [...canvas.querySelectorAll('graph-node')];
      const boxes = nodes.map((node) => {
        const rect = node.getBoundingClientRect();
        return {
          id: node.id,
          width: rect.width,
          height: rect.height,
          x: rect.x,
          y: rect.y,
          text: node.textContent
        };
      });
      return {
        readonly: canvas.hasAttribute('data-readonly'),
        editorNodeCount: editor.getNodes().length,
        editorConnectionCount: editor.getConnections().length,
        domNodeCount: nodes.length,
        boxes
      };
    })()
    `;
    const evaluation = await withTimeout(page.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    }), 15000, 'node-canvas adapter Runtime.evaluate');
    if (evaluation.exceptionDetails) {
      throw new Error(evaluation.exceptionDetails.text || 'NodeCanvas adapter evaluation failed');
    }
    const result = evaluation.result.value;

    assert.equal(result.readonly, true);
    assert.equal(result.editorNodeCount, 2);
    assert.equal(result.editorConnectionCount, 1);
    assert.equal(result.domNodeCount, 2);
    assert.ok(result.boxes.every((box) => box.width > 1 && box.height > 1));
    assert.ok(result.boxes.some((box) => box.text.includes('Source')));
    assert.ok(result.boxes.some((box) => box.text.includes('Target')));
  } finally {
    await page?.close?.();
    await closeChromeSession(chromeSession);
    await server.close();
  }
});

test('node-canvas grid LOD and chat pattern aliases remain independent in computed styles', { timeout: BROWSER_SMOKE_TIMEOUT_MS }, async () => {
  const chromePath = findChrome();
  assertBrowserSmokeRuntime();

  const server = await createStaticServer();
  let chromeSession;
  let page;
  try {
    chromeSession = await launchChromeSession(chromePath, 'grid LOD and chat pattern smoke');
    page = await withTimeout(
      openPage(chromeSession.endpoint, `${server.url}/demo/cascade-theme-lab.html?v=grid-chat-pattern-smoke`),
      22000,
      'grid and chat pattern page open'
    );
    const expression = String.raw`
    (async () => {
      const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
      await Promise.all([
        customElements.whenDefined('node-canvas'),
        customElements.whenDefined('cell-bg'),
        customElements.whenDefined('chat-workspace'),
        customElements.whenDefined('chat-transcript')
      ]);

      const canvas = document.createElement('node-canvas');
      canvas.style.cssText = 'display:block;width:640px;height:360px;--sn-grid-size:20px;';
      document.body.append(canvas);
      canvas.setEditorModel({ readonly: true, nodes: [], connections: [], positions: {} });
      await frame();
      canvas.$.zoom = 0.08;
      canvas._updateTransform();
      await frame();
      const gridAt20 = getComputedStyle(canvas).backgroundSize;
      canvas.style.setProperty('--sn-grid-size', '24px');
      await frame();
      const gridAt24 = getComputedStyle(canvas).backgroundSize;

      document.documentElement.style.setProperty('--sn-cell-base-alpha', '0.047');
      document.documentElement.style.setProperty('--sn-cell-alpha-span', '0.175');
      document.documentElement.style.setProperty('--sn-chat-cell-base-alpha', '0.012');
      document.documentElement.style.setProperty('--sn-chat-cell-alpha-span', '0.070');

      const generic = document.createElement('cell-bg');
      const workspace = document.createElement('chat-workspace');
      const transcript = document.createElement('chat-transcript');
      const transcriptBackground = document.createElement('cell-bg');
      transcriptBackground.slot = 'background';
      transcript.append(transcriptBackground);
      document.body.append(generic, workspace, transcript);
      for (let index = 0; index < 4; index += 1) await frame();

      const workspaceBackground = workspace.getBackground();
      const readAlpha = (element) => {
        const style = getComputedStyle(element);
        return {
          base: style.getPropertyValue('--sn-cell-base-alpha').trim(),
          span: style.getPropertyValue('--sn-cell-alpha-span').trim()
        };
      };
      const result = {
        gridAt20,
        gridAt24,
        generic: readAlpha(generic),
        workspace: readAlpha(workspaceBackground),
        transcript: readAlpha(transcriptBackground)
      };
      canvas.remove();
      generic.remove();
      workspace.remove();
      transcript.remove();
      return result;
    })()
    `;
    const evaluation = await withTimeout(page.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    }), 15000, 'grid and chat pattern Runtime.evaluate');
    if (evaluation.exceptionDetails) {
      throw new Error(evaluation.exceptionDetails.text || 'Grid and chat pattern evaluation failed');
    }
    const result = evaluation.result.value;

    assert.ok(Math.abs(cssNumber(result.gridAt20) - 12.8) < 0.02, JSON.stringify(result));
    assert.ok(Math.abs(cssNumber(result.gridAt24) - 15.36) < 0.02, JSON.stringify(result));
    assert.deepEqual(result.generic, { base: '0.047', span: '0.175' });
    assert.deepEqual(result.workspace, { base: '0.012', span: '0.070' });
    assert.deepEqual(result.transcript, { base: '0.012', span: '0.070' });
  } finally {
    await page?.close?.();
    await closeChromeSession(chromeSession);
    await server.close();
  }
});

test('node-canvas context menu uses viewport coordinates and clamps to visible bounds', { timeout: BROWSER_SMOKE_TIMEOUT_MS }, async () => {
  const chromePath = findChrome();
  assertBrowserSmokeRuntime();

  const server = await createStaticServer();
  let chromeSession;
  let page;
  try {
    chromeSession = await launchChromeSession(chromePath, 'node canvas context menu positioning smoke');
    page = await withTimeout(
      openPage(chromeSession.endpoint, `${server.url}/demo/cascade-theme-lab.html?v=context-menu-position-smoke`),
      22000,
      'context menu positioning page open'
    );
    const expression = String.raw`
    (async () => {
      const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
      await customElements.whenDefined('node-canvas');

      const fixture = document.createElement('div');
      fixture.style.cssText = 'position:fixed;left:320px;top:120px;width:640px;height:360px;z-index:2147483000;';
      const canvas = document.createElement('node-canvas');
      canvas.style.cssText = 'display:block;width:100%;height:100%;';
      fixture.append(canvas);
      document.body.append(fixture);
      canvas.setEditorModel({ readonly: false, nodes: [], connections: [], positions: {} });
      canvas.setChrome(true);
      for (let index = 0; index < 3; index += 1) await frame();

      const container = canvas.ref.canvasContainer;
      const canvasRect = container.getBoundingClientRect();
      const edgeX = Math.min(window.innerWidth - 2, canvasRect.right - 2);
      const edgeY = Math.min(window.innerHeight - 2, canvasRect.bottom - 2);
      container.dispatchEvent(new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        clientX: edgeX,
        clientY: edgeY,
      }));
      for (let index = 0; index < 6; index += 1) await frame();
      const menu = canvas.ref.contextMenu;
      const edgeRect = menu.getBoundingClientRect();
      const edgeOpen = menu.matches(':popover-open');

      const innerX = canvasRect.left + 120;
      const innerY = canvasRect.top + 80;
      container.dispatchEvent(new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        clientX: innerX,
        clientY: innerY,
      }));
      for (let index = 0; index < 6; index += 1) await frame();
      const innerRect = menu.getBoundingClientRect();
      const innerOpen = menu.matches(':popover-open');
      const result = {
        viewport: { width: window.innerWidth, height: window.innerHeight },
        canvas: { left: canvasRect.left, top: canvasRect.top },
        edge: { left: edgeRect.left, top: edgeRect.top, right: edgeRect.right, bottom: edgeRect.bottom, open: edgeOpen },
        inner: { left: innerRect.left, top: innerRect.top, open: innerOpen },
        requested: { x: innerX, y: innerY },
      };
      menu.hide();
      fixture.remove();
      return result;
    })()
    `;
    const evaluation = await withTimeout(page.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    }), 15000, 'context menu positioning Runtime.evaluate');
    if (evaluation.exceptionDetails) {
      throw new Error(evaluation.exceptionDetails.text || 'Context menu positioning evaluation failed');
    }
    const result = evaluation.result.value;

    assert.equal(result.edge.open, true, JSON.stringify(result));
    assert.ok(result.edge.left >= 7.5, JSON.stringify(result));
    assert.ok(result.edge.top >= 7.5, JSON.stringify(result));
    assert.ok(result.edge.right <= result.viewport.width - 7.5, JSON.stringify(result));
    assert.ok(result.edge.bottom <= result.viewport.height - 7.5, JSON.stringify(result));
    assert.equal(result.inner.open, true, JSON.stringify(result));
    assert.ok(Math.abs(result.inner.left - result.requested.x) < 0.75, JSON.stringify(result));
    assert.ok(Math.abs(result.inner.top - result.requested.y) < 0.75, JSON.stringify(result));
  } finally {
    await page?.close?.();
    await closeChromeSession(chromeSession);
    await server.close();
  }
});

test('node-canvas context menu survives native right-click pointer sequencing', { timeout: BROWSER_SMOKE_TIMEOUT_MS }, async () => {
  const chromePath = findChrome();
  assertBrowserSmokeRuntime();

  const server = await createStaticServer();
  let chromeSession;
  let page;
  try {
    chromeSession = await launchChromeSession(chromePath, 'node canvas native right-click smoke');
    page = await withTimeout(
      openPage(chromeSession.endpoint, `${server.url}/demo/cascade-theme-lab.html?v=context-menu-native-pointer-smoke`),
      22000,
      'native right-click page open'
    );
    const setup = await page.send('Runtime.evaluate', {
      expression: String.raw`
      (async () => {
        const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
        await customElements.whenDefined('node-canvas');
        const fixture = document.createElement('div');
        fixture.id = 'context-menu-native-pointer-fixture';
        fixture.style.cssText = 'position:fixed;left:320px;top:120px;width:640px;height:360px;z-index:2147483000;';
        const canvas = document.createElement('node-canvas');
        canvas.style.cssText = 'display:block;width:100%;height:100%;';
        fixture.append(canvas);
        document.body.append(fixture);
        canvas.setEditorModel({ readonly: false, nodes: [], connections: [], positions: {} });
        canvas.setChrome(true);
        for (let index = 0; index < 3; index += 1) await frame();
        const container = canvas.ref.canvasContainer;
        const menu = canvas.ref.contextMenu;
        window.__snContextTrace = [];
        for (const type of ['pointerdown', 'contextmenu', 'pointerup']) {
          container.addEventListener(type, (event) => window.__snContextTrace.push({ type, buttons: event.buttons }));
        }
        for (const type of ['beforetoggle', 'toggle']) {
          menu.addEventListener(type, (event) => window.__snContextTrace.push({ type, state: event.newState }));
        }
        const rect = container.getBoundingClientRect();
        return { x: rect.left + 160, y: rect.top + 120 };
      })()
      `,
      awaitPromise: true,
      returnByValue: true,
    });
    if (setup.exceptionDetails) {
      throw new Error(setup.exceptionDetails.text || 'Native right-click setup failed');
    }
    const point = setup.result.value;

    const pendingLifecycleInspection = await page.send('Runtime.evaluate', {
      expression: String.raw`
      (async () => {
        const fixture = document.getElementById('context-menu-native-pointer-fixture');
        const canvas = fixture.querySelector('node-canvas');
        const menu = canvas.ref.contextMenu;
        const container = canvas.ref.canvasContainer;
        const items = [{ label: 'Inspect', action: () => {} }];
        const errors = [];
        const onError = (event) => errors.push(event.error?.name || event.message || 'unknown');
        window.addEventListener('error', onError);

        const pendingEvent = (pointerId) => new PointerEvent('contextmenu', {
          bubbles: true,
          button: 2,
          buttons: 2,
          pointerId,
        });
        const snapshot = () => ({
          open: menu.matches(':popover-open'),
          visible: menu.$.visible,
          itemCount: menu.querySelectorAll('ctx-item').length,
        });

        menu.show(${point.x}, ${point.y}, items, container, pendingEvent(41));
        menu.hide();
        await new Promise((resolve) => setTimeout(resolve, 30));
        const hiddenBeforeFirstOpen = snapshot();

        menu.show(${point.x}, ${point.y}, items, container, pendingEvent(42));
        window.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 42 }));
        await new Promise((resolve) => setTimeout(resolve, 30));
        const cancelledBeforeFirstOpen = snapshot();

        menu.show(${point.x}, ${point.y}, items, container, pendingEvent(43));
        window.dispatchEvent(new Event('blur'));
        await new Promise((resolve) => setTimeout(resolve, 30));
        const blurredBeforeFirstOpen = snapshot();

        window.removeEventListener('error', onError);
        return { hiddenBeforeFirstOpen, cancelledBeforeFirstOpen, blurredBeforeFirstOpen, errors };
      })()
      `,
      awaitPromise: true,
      returnByValue: true,
    });
    if (pendingLifecycleInspection.exceptionDetails) {
      throw new Error(pendingLifecycleInspection.exceptionDetails.text || 'Pending context-menu lifecycle inspection failed');
    }
    const pendingLifecycle = pendingLifecycleInspection.result.value;
    assert.deepEqual(pendingLifecycle.hiddenBeforeFirstOpen, { open: false, visible: false, itemCount: 0 });
    assert.deepEqual(pendingLifecycle.cancelledBeforeFirstOpen, { open: false, visible: false, itemCount: 0 });
    assert.deepEqual(pendingLifecycle.blurredBeforeFirstOpen, { open: false, visible: false, itemCount: 0 });
    assert.deepEqual(pendingLifecycle.errors, []);

    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y });
    await page.send('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x: point.x,
      y: point.y,
      button: 'right',
      buttons: 2,
      clickCount: 1,
    });
    const heldInspection = await page.send('Runtime.evaluate', {
      expression: String.raw`
      (async () => {
        await new Promise((resolve) => setTimeout(resolve, 120));
        const fixture = document.getElementById('context-menu-native-pointer-fixture');
        const menu = fixture.querySelector('node-canvas').ref.contextMenu;
        return {
          open: menu.matches(':popover-open'),
          visible: menu.$.visible,
          trace: [...window.__snContextTrace],
        };
      })()
      `,
      awaitPromise: true,
      returnByValue: true,
    });
    if (heldInspection.exceptionDetails) {
      throw new Error(heldInspection.exceptionDetails.text || 'Held right-click inspection failed');
    }
    const heldResult = heldInspection.result.value;
    assert.equal(heldResult.open, false, JSON.stringify(heldResult));
    await page.send('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x: point.x,
      y: point.y,
      button: 'right',
      buttons: 0,
      clickCount: 1,
    });

    const inspectOpenMenu = String.raw`
      (async () => {
        await new Promise((resolve) => setTimeout(resolve, 120));
        const fixture = document.getElementById('context-menu-native-pointer-fixture');
        const menu = fixture.querySelector('node-canvas').ref.contextMenu;
        return {
          open: menu.matches(':popover-open'),
          visible: menu.$.visible,
          itemCount: menu.querySelectorAll('ctx-item').length,
          trace: [...window.__snContextTrace],
        };
      })()
    `;
    const firstInspection = await page.send('Runtime.evaluate', {
      expression: inspectOpenMenu,
      awaitPromise: true,
      returnByValue: true,
    });
    if (firstInspection.exceptionDetails) {
      throw new Error(firstInspection.exceptionDetails.text || 'Initial native right-click inspection failed');
    }
    const firstResult = firstInspection.result.value;
    assert.equal(firstResult.open, true, JSON.stringify(firstResult));
    assert.equal(firstResult.visible, true, JSON.stringify(firstResult));
    assert.ok(firstResult.itemCount > 0, JSON.stringify(firstResult));

    const directRepeatInspection = await page.send('Runtime.evaluate', {
      expression: String.raw`
      (async () => {
        const fixture = document.getElementById('context-menu-native-pointer-fixture');
        const canvas = fixture.querySelector('node-canvas');
        const menu = canvas.ref.contextMenu;
        const container = canvas.ref.canvasContainer;
        const items = [{ label: 'Inspect', action: () => {} }];
        const errors = [];
        const onError = (event) => errors.push(event.error?.name || event.message || 'unknown');
        window.addEventListener('error', onError);
        menu.show(${point.x + 12}, ${point.y + 12}, items, container);
        await new Promise((resolve) => setTimeout(resolve, 30));
        menu.show(${point.x + 24}, ${point.y + 24}, items, container);
        await new Promise((resolve) => setTimeout(resolve, 30));
        window.removeEventListener('error', onError);
        return {
          open: menu.matches(':popover-open'),
          visible: menu.$.visible,
          itemCount: menu.querySelectorAll('ctx-item').length,
          errors,
        };
      })()
      `,
      awaitPromise: true,
      returnByValue: true,
    });
    if (directRepeatInspection.exceptionDetails) {
      throw new Error(directRepeatInspection.exceptionDetails.text || 'Direct repeated context-menu show inspection failed');
    }
    const directRepeat = directRepeatInspection.result.value;
    assert.equal(directRepeat.open, true, JSON.stringify(directRepeat));
    assert.equal(directRepeat.visible, true, JSON.stringify(directRepeat));
    assert.ok(directRepeat.itemCount > 0, JSON.stringify(directRepeat));
    assert.deepEqual(directRepeat.errors, []);

    await page.send('Runtime.evaluate', {
      expression: 'window.__snContextTrace.length = 0',
      returnByValue: true,
    });
    const secondPoint = { x: point.x + 40, y: point.y + 30 };
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: secondPoint.x, y: secondPoint.y });
    await page.send('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x: secondPoint.x,
      y: secondPoint.y,
      button: 'right',
      buttons: 2,
      clickCount: 1,
    });
    await page.send('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x: secondPoint.x,
      y: secondPoint.y,
      button: 'right',
      buttons: 0,
      clickCount: 1,
    });

    const secondInspection = await page.send('Runtime.evaluate', {
      expression: inspectOpenMenu,
      awaitPromise: true,
      returnByValue: true,
    });
    if (secondInspection.exceptionDetails) {
      throw new Error(secondInspection.exceptionDetails.text || 'Repeated native right-click inspection failed');
    }
    const secondResult = secondInspection.result.value;
    assert.equal(secondResult.open, true, JSON.stringify(secondResult));
    assert.equal(secondResult.visible, true, JSON.stringify(secondResult));
    assert.ok(secondResult.itemCount > 0, JSON.stringify(secondResult));

    await page.send('Runtime.evaluate', {
      expression: 'window.__snContextTrace.length = 0',
      returnByValue: true,
    });
    const cancelledPoint = { x: point.x + 80, y: point.y + 60 };
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: cancelledPoint.x, y: cancelledPoint.y });
    await page.send('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x: cancelledPoint.x,
      y: cancelledPoint.y,
      button: 'right',
      buttons: 2,
      clickCount: 1,
    });
    await page.send('Runtime.evaluate', {
      expression: String.raw`
      (() => {
        const fixture = document.getElementById('context-menu-native-pointer-fixture');
        fixture.querySelector('node-canvas').ref.contextMenu.hide();
        return true;
      })()
      `,
      returnByValue: true,
    });
    await page.send('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x: cancelledPoint.x,
      y: cancelledPoint.y,
      button: 'right',
      buttons: 0,
      clickCount: 1,
    });
    const cancelledInspection = await page.send('Runtime.evaluate', {
      expression: inspectOpenMenu,
      awaitPromise: true,
      returnByValue: true,
    });
    if (cancelledInspection.exceptionDetails) {
      throw new Error(cancelledInspection.exceptionDetails.text || 'Cancelled native right-click inspection failed');
    }
    const cancelledResult = cancelledInspection.result.value;
    assert.equal(cancelledResult.open, false, JSON.stringify(cancelledResult));
    assert.equal(cancelledResult.visible, false, JSON.stringify(cancelledResult));
    assert.equal(cancelledResult.itemCount, 0, JSON.stringify(cancelledResult));

    const cleanup = await page.send('Runtime.evaluate', {
      expression: String.raw`
      (async () => {
        const fixture = document.getElementById('context-menu-native-pointer-fixture');
        const menu = fixture.querySelector('node-canvas').ref.contextMenu;
        menu.hide();
        fixture.remove();
        delete window.__snContextTrace;
        return true;
      })()
      `,
      awaitPromise: true,
      returnByValue: true,
    });
    if (cleanup.exceptionDetails) {
      throw new Error(cleanup.exceptionDetails.text || 'Native right-click cleanup failed');
    }
  } finally {
    await page?.close?.();
    await closeChromeSession(chromeSession);
    await server.close();
  }
});

test('standalone applyCascadeTheme computed style regression without preloading', { timeout: BROWSER_SMOKE_TIMEOUT_MS }, async () => {
  const chromePath = findChrome();
  assertBrowserSmokeRuntime();

  const server = await createStaticServer();
  let chromeSession;
  let page;
  try {
    chromeSession = await launchChromeSession(chromePath, 'cascade theme computed style regression');
    page = await withTimeout(
      openPage(chromeSession.endpoint, `${server.url}/demo/standalone-theme-fixture.html?v=cascade-theme-regression`),
      22000,
      'cascade theme regression page open'
    );
    const expression = String.raw`
    (async () => {
      const errors = [];
      const handleErr = (msg) => errors.push(String(msg));
      window.addEventListener('error', (e) => handleErr(e.message));
      window.addEventListener('unhandledrejection', (e) => handleErr(e.reason));

      const iframe = document.createElement('iframe');
      iframe.width = '360';
      iframe.height = '280';
      iframe.style.border = '0';
      const loaded = new Promise((resolve, reject) => {
        iframe.addEventListener('load', resolve, { once: true });
        iframe.addEventListener('error', reject, { once: true });
      });
      iframe.src = location.href;
      document.body.append(iframe);
      await loaded;

      const iframeWindow = iframe.contentWindow;
      const idoc = iframe.contentDocument;
      iframeWindow.addEventListener('error', (e) => handleErr(e.message));
      iframeWindow.addEventListener('unhandledrejection', (e) => handleErr(e.reason));
      const [, themeModule, rendererModule, nodeCanvasStyles, canvasRendererModule] = await iframeWindow.eval(
        "Promise.all([import('../menu/ContextMenu/ContextMenu.js'), import('../themes/cascade-theme.js'), import('../canvas/ConnectionRenderer.js'), import('../canvas/NodeCanvas/NodeCanvas.css.js'), import('../canvas/CanvasConnectionRenderer.js')])"
      );
      await iframeWindow.customElements.whenDefined('context-menu');
      const { applyCascadeTheme } = themeModule;
      const frame = () => new Promise((resolve) => iframeWindow.requestAnimationFrame(resolve));

      idoc.documentElement.style.cssText = 'width:100%;height:100%;';
      idoc.body.style.cssText = 'width:100%;height:100%;margin:0;overflow:hidden;';
      const container = idoc.createElement('div');
      container.id = 'theme-regression-fixture';
      container.style.cssText = 'position:fixed;inset:0;';
      idoc.body.append(container);
      applyCascadeTheme(container, { mode: 'dark', radius: 'medium', density: 'product' });
      idoc.adoptedStyleSheets = [...idoc.adoptedStyleSheets, nodeCanvasStyles.styles];

      const graphHost = idoc.createElement('node-canvas');
      const markerSvg = idoc.createElementNS('http://www.w3.org/2000/svg', 'svg');
      container.append(graphHost);
      graphHost.append(markerSvg);

      const nodeViews = new Map();
      const createNodeView = (id, x, y) => {
        const el = idoc.createElement('div');
        el._position = { x, y };
        el._usedCoords = [];
        el._slotCache = new Map();
        el.offsetWidth = 10;
        el.offsetHeight = 10;
        el._cachedW = 10;
        el._cachedH = 10;
        nodeViews.set(id, el);
      };

      createNodeView('nodeA', -100, 25);
      createNodeView('nodeB', 150, 25);
      createNodeView('nodeC', 20, -50);
      createNodeView('nodeD', 30, 100);

      const editor = {
        getNode: () => ({
          shape: 'rectangle',
          outputs: { out: { socket: { color: '#010203', name: 'data' } } },
          inputs: { in: { socket: { color: '#010203', name: 'data' } } },
        }),
      };
      const connRenderer = new rendererModule.ConnectionRenderer({
        svgLayer: markerSvg,
        nodeViews,
        editor,
        onConnectionClick: () => {},
        getZoom: () => 1
      });
      connRenderer.setPathStyle('straight');

      const connDimmed = {
        id: 'trace-color',
        from: 'nodeA',
        out: 'out',
        to: 'nodeB',
        in: 'in',
        direction: 'forward',
        design: { marker: { role: 'flow' } },
      };

      connRenderer.add(connDimmed);

      const traceMarker = markerSvg.querySelector('[data-conn-marker="trace-color"]');
      const traceMarkerStyle = iframeWindow.getComputedStyle(traceMarker);
      const traceMarkerColor = traceMarkerStyle.color;
      const traceMarkerOpacity = traceMarkerStyle.opacity;
      const traceMarkerBody = traceMarker.querySelector('rect');
      const traceMarkerArrowPoints = traceMarker.querySelector('polygon')?.getAttribute('points') || '';

      const connActive = {
        id: 'active-color',
        from: 'nodeC',
        out: 'out',
        to: 'nodeD',
        in: 'in',
        direction: 'forward',
        design: { marker: { role: 'flow' } },
      };
      connRenderer.add(connActive);

      const pathDimmed = markerSvg.querySelector('[data-conn-id="trace-color"]');
      const pathActive = markerSvg.querySelector('[data-conn-id="active-color"]');
      pathDimmed.setAttribute('data-dimmed', '');
      pathActive.setAttribute('data-active-conn', '');

      connRenderer.setSelectionState(true, new Set(['active-color']), new Set());

      const dimmedTraceMarkerStyle = iframeWindow.getComputedStyle(traceMarker);
      const dimmedTraceMarkerOpacity = dimmedTraceMarkerStyle.opacity;
      const dimmedTraceMarkerVisibility = dimmedTraceMarkerStyle.visibility;

      rendererModule.updateSvgMarker('active-color', {
        type: 'flow',
        x: 30,
        y: 30,
        angle: Math.PI / 2,
        direction: 'forward',
      }, markerSvg, '#010203');
      const activeMarker = markerSvg.querySelector('[data-conn-marker="active-color"]');
      const activeMarkerColor = iframeWindow.getComputedStyle(activeMarker).color;
      const activePathColor = iframeWindow.getComputedStyle(pathActive).stroke;
      const colorProbeCanvas = idoc.createElement('canvas');
      colorProbeCanvas.width = 1;
      colorProbeCanvas.height = 1;
      const colorProbeContext = colorProbeCanvas.getContext('2d');
      const resolveColorPixel = (color) => {
        colorProbeContext.clearRect(0, 0, 1, 1);
        colorProbeContext.fillStyle = color;
        colorProbeContext.fillRect(0, 0, 1, 1);
        return Array.from(colorProbeContext.getImageData(0, 0, 1, 1).data);
      };
      const activeMarkerPixel = resolveColorPixel(activeMarkerColor);
      const activePathPixel = resolveColorPixel(activePathColor);

      rendererModule.updateSvgMarker('junction-ring', {
        type: 'junction',
        x: 80,
        y: 20,
        angle: 0,
      }, markerSvg, '#010203');
      const junctionCircles = Array.from(
        markerSvg.querySelectorAll('[data-conn-marker="junction-ring"] circle'),
      );

      const canvas = idoc.createElement('canvas');
      const dotLayer = idoc.createElement('div');
      graphHost.append(canvas, dotLayer);
      const canvasContext = canvas.getContext('2d');
      const markerRects = [];
      const pathStrokes = [];
      const nativeFillRect = canvasContext.fillRect.bind(canvasContext);
      const nativeStroke = canvasContext.stroke.bind(canvasContext);
      canvasContext.fillRect = (...args) => {
        markerRects.push({ args, color: canvasContext.fillStyle });
        return nativeFillRect(...args);
      };
      canvasContext.stroke = (...args) => {
        pathStrokes.push({
          color: canvasContext.strokeStyle,
          lineWidth: canvasContext.lineWidth,
        });
        return nativeStroke(...args);
      };
      const canvasRenderer = new canvasRendererModule.CanvasConnectionRenderer({
        canvasLayer: canvas,
        dotLayer,
        nodeViews,
        editor,
        getZoom: () => 1,
        getPan: () => ({ x: 0, y: 0 }),
      });
      canvasRenderer.setPathStyle('straight');
      canvasRenderer.addBatch([connDimmed, connActive]);

      markerRects.length = 0;
      canvasRenderer.setSelectionState(true, new Set(['active-color']), new Set());
      const canvasVisibleMarkerCount = markerRects.length;

      markerRects.length = 0;
      pathStrokes.length = 0;
      canvasRenderer.setSelectionState(
        true,
        new Set(['active-color']),
        new Set(['active-color']),
      );
      const canvasSelectedMarkerColor = markerRects.at(-1)?.color || '';
      const canvasSelectedPathColor = pathStrokes.reduce(
        (widest, entry) => entry.lineWidth > widest.lineWidth ? entry : widest,
        { color: '', lineWidth: 0 },
      ).color;
      const selectedColorProbe = idoc.createElement('span');
      selectedColorProbe.style.color = 'var(--sn-conn-selected)';
      container.append(selectedColorProbe);
      const selectedResolvedColor = iframeWindow.getComputedStyle(selectedColorProbe).color;
      selectedColorProbe.remove();
      const previousCanvasColor = canvasContext.fillStyle;
      canvasContext.fillStyle = selectedResolvedColor;
      const canvasSelectedExpectedColor = canvasContext.fillStyle;
      canvasContext.fillStyle = previousCanvasColor;
      canvasRenderer.destroy();
      canvas.remove();
      dotLayer.remove();

      const hasSystemSheet = Array.from(idoc.adoptedStyleSheets).some(sheet => {
        try {
          return Array.from(sheet.cssRules).some(rule => rule.cssText.includes('--sn-sys-surface'));
        } catch {
          return false;
        }
      });
      const hasFoundationSheet = Array.from(idoc.adoptedStyleSheets).some(sheet => {
        try {
          return Array.from(sheet.cssRules).some(rule => rule.cssText.includes('--sn-font'));
        } catch {
          return false;
        }
      });

      const menu = idoc.createElement('context-menu');
      container.append(menu);

      const items = iframeWindow.eval("[\n" +
        "  { label: 'Option 1', icon: 'check', action: function() {} },\n" +
        "  { label: 'Option 2', icon: 'close', action: function() {} },\n" +
        "]");

      menu.show(150, 150, items);
      for (let i = 0; i < 3; i++) await frame();

      menu.show(iframeWindow.innerWidth - 4, iframeWindow.innerHeight - 4, items);
      for (let i = 0; i < 3; i++) await frame();

      const buttonsDark = Array.from(menu.querySelectorAll('.sn-ctx-btn'));
      const heightsDark = buttonsDark.map(b => b.getBoundingClientRect().height);
      const stylesDark = buttonsDark.map(b => iframeWindow.getComputedStyle(b));
      const fontSizesDark = stylesDark.map(style => style.fontSize);
      const paddingsDark = stylesDark.map(style => style.padding);
      const radiusesDark = stylesDark.map(style => style.borderRadius);
      const buttonColorDark = stylesDark[0]?.color || '';
      const menuBgDark = iframeWindow.getComputedStyle(menu).backgroundColor;

      let overlapDark = false;
      for (let i = 0; i < buttonsDark.length - 1; i++) {
        const rectA = buttonsDark[i].getBoundingClientRect();
        const rectB = buttonsDark[i + 1].getBoundingClientRect();
        if (rectA.bottom > rectB.top + 0.1) {
          overlapDark = true;
        }
      }

      const lateItems = iframeWindow.eval("[\n" +
        "  { label: 'Option 1', icon: 'check', action: function() {} },\n" +
        "  { label: 'Option 2', icon: 'close', action: function() {} },\n" +
        "  { label: 'An Extremely Long Option Label For Testing Stability and Late Growth', icon: 'edit', action: function() {} },\n" +
        "  { label: 'Option 4', icon: 'delete', action: function() {} },\n" +
        "  { label: 'Option 5', icon: 'settings', action: function() {} },\n" +
        "]");
      menu.show(iframeWindow.innerWidth - 4, iframeWindow.innerHeight - 4, lateItems);
      for (let i = 0; i < 5; i++) await frame();

      const rectLate = menu.getBoundingClientRect();
      const fitsInViewport = rectLate.left >= 0 && rectLate.top >= 0 &&
        rectLate.right <= iframeWindow.innerWidth &&
        rectLate.bottom <= iframeWindow.innerHeight;

      iframe.width = '160';
      for (let i = 0; i < 3; i++) await frame();
      const narrowItems = iframeWindow.eval("[{ label: 'Action', detail: 'unbreakable-detail-value-that-must-not-overflow', action: function() {} }]");
      menu.show(iframeWindow.innerWidth - 2, 40, narrowItems);
      for (let i = 0; i < 3; i++) await frame();
      const narrowRect = menu.getBoundingClientRect();
      const narrowDetail = menu.querySelector('.sn-ctx-detail');
      const narrowDetailRect = narrowDetail.getBoundingClientRect();
      const narrowFitsInViewport = narrowRect.left >= 0 &&
        narrowRect.right <= iframeWindow.innerWidth &&
        menu.scrollWidth <= menu.clientWidth &&
        narrowDetailRect.right <= narrowRect.right;

      iframe.width = '360';
      for (let i = 0; i < 3; i++) await frame();

      applyCascadeTheme(container, { mode: 'light' });
      menu.show(100, 100, items);
      for (let i = 0; i < 3; i++) await frame();

      const containerStyle = iframeWindow.getComputedStyle(container);
      const menuStyle = iframeWindow.getComputedStyle(menu);
      const lightButton = menu.querySelector('.sn-ctx-btn');
      if (!lightButton) {
        throw new Error('Iframe context menu did not render items: ' + menu.innerHTML);
      }
      const buttonStyleLight = iframeWindow.getComputedStyle(lightButton);

      const results = {
        hasSystemSheet,
        hasFoundationSheet,
        ownerRealm: menu.ownerDocument === idoc,
        allHeightsNonZero: heightsDark.every(h => h > 0),
        overlapDark,
        fitsInViewport,
        narrowFitsInViewport,
        fontSizesDark,
        paddingsDark,
        radiusesDark,
        buttonColorDark,
        buttonColorLight: buttonStyleLight.color,
        rowPaddingLight: buttonStyleLight.padding,
        menuBgDark,
        menuBgLight: menuStyle.backgroundColor,
        traceMarkerColor,
        traceMarkerOpacity,
        dimmedTraceMarkerOpacity,
        dimmedTraceMarkerVisibility,
        traceMarkerHidden: traceMarker.hasAttribute('data-collision-hidden'),
        traceMarkerTransform: traceMarker.getAttribute('transform'),
        dimmedPathD: pathDimmed.getAttribute('d'),
        activePathD: pathActive.getAttribute('d'),
        traceMarkerType: traceMarker.getAttribute('data-type'),
        traceMarkerHasDiodeBody: Boolean(traceMarker.querySelector('rect') && traceMarker.querySelector('polygon')),
        traceMarkerWidth: Number(traceMarkerBody?.getAttribute('width')),
        traceMarkerHeight: Number(traceMarkerBody?.getAttribute('height')),
        traceMarkerArrowPoints,
        activeMarkerColor,
        activePathColor,
        activeMarkerPixel,
        activePathPixel,
        activeMarkerHasState: activeMarker.hasAttribute('data-active-conn'),
        junctionRadii: junctionCircles.map(circle => Number(circle.getAttribute('r'))),
        junctionFills: junctionCircles.map(circle => circle.getAttribute('fill')),
        canvasVisibleMarkerCount,
        canvasSelectedMarkerColor,
        canvasSelectedPathColor,
        canvasSelectedExpectedColor,
        canvasPathStrokes: pathStrokes,
        errors,
        containerBg: containerStyle.getPropertyValue('--sn-sys-surface').trim(),
        menuPadding: menuStyle.padding,
        menuFont: menuStyle.fontFamily,
        menuRadius: menuStyle.borderRadius,
        menuBorder: menuStyle.border,
        menuShadow: menuStyle.boxShadow,
      };

      menu.hide();
      iframe.remove();
      return results;
    })()
    `;

    const evaluation = await withTimeout(page.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    }), 15000, 'computed style evaluation');
    if (evaluation.exceptionDetails) {
      const callFrames = evaluation.exceptionDetails.stackTrace?.callFrames
        ?.map((frame) => `${frame.functionName || '<anonymous>'} (${frame.url}:${frame.lineNumber + 1}:${frame.columnNumber + 1})`)
        .join('\n');
      throw new Error(
        [evaluation.exceptionDetails.exception?.description, callFrames]
          .filter(Boolean)
          .join('\n')
          || evaluation.exceptionDetails.text
          || 'Computed style evaluation failed',
      );
    }
    const res = evaluation.result.value;

    assert.equal(res.errors.length, 0, 'Should have no errors: ' + JSON.stringify(res.errors));
    assert.equal(res.hasSystemSheet, true, 'Iframe should have system sheet');
    assert.equal(res.hasFoundationSheet, true, 'Iframe should have foundation sheet');
    assert.equal(res.ownerRealm, true, 'Menu should execute in its iframe owner realm');
    assert.equal(res.allHeightsNonZero, true, 'All button heights must be nonzero');
    assert.equal(res.overlapDark, false, 'Buttons must not overlap');
    assert.equal(res.fitsInViewport, true, 'Menu must be clamped to the iframe viewport');
    assert.equal(res.narrowFitsInViewport, true, 'Menu detail must not overflow a 160px iframe viewport');

    assert.ok(res.containerBg.startsWith('oklch') || res.containerBg.startsWith('rgb'), 'Container background must resolve: ' + res.containerBg);
    assert.notEqual(res.buttonColorDark, res.buttonColorLight, 'Dark and light menu rows must resolve distinct foreground colors');
    assert.notEqual(res.menuBgDark, res.menuBgLight, 'Dark and light menu surfaces must resolve distinct backgrounds');
    assert.equal(res.traceMarkerColor, 'rgb(1, 2, 3)', 'SVG marker must inherit the routed trace color');
    assert.equal(res.traceMarkerOpacity, '1', 'SVG marker must remain fully opaque');
    assert.equal(
      res.dimmedTraceMarkerVisibility,
      'hidden',
      'Dimmed SVG marker crossing active route must be hidden: ' + JSON.stringify({
        hidden: res.traceMarkerHidden,
        marker: res.traceMarkerTransform,
        dimmedPath: res.dimmedPathD,
        activePath: res.activePathD,
      }),
    );
    assert.equal(res.traceMarkerType, 'flow');
    assert.equal(res.traceMarkerHasDiodeBody, true);
    assert.equal(res.traceMarkerWidth, 28.8, 'SVG flow marker width must match the scaled diode body');
    assert.equal(res.traceMarkerHeight, 16, 'SVG flow marker height must match the scaled diode body');
    assert.equal(res.traceMarkerArrowPoints, '-7.2,-5 6,0 -7.2,5', 'SVG flow marker arrow must scale with its body');
    assert.equal(res.activeMarkerHasState, true, 'Late-rendered marker must inherit active connection state');
    assert.deepEqual(
      res.activeMarkerPixel,
      res.activePathPixel,
      'Active marker and connection must resolve the same color: ' + JSON.stringify({
        markerHasState: res.activeMarkerHasState,
        markerColor: res.activeMarkerColor,
        pathColor: res.activePathColor,
      }),
    );
    assert.deepEqual(res.junctionRadii, [14, 6], 'Junction must render an outer marker and connector-sized inner cutout');
    assert.deepEqual(res.junctionFills, [
      'currentColor',
      'var(--sn-canvas-graph-bg, var(--sn-sys-surface))',
    ]);
    assert.equal(res.canvasVisibleMarkerCount, 1, 'Canvas must hide only the marker crossed by the active route');
    assert.equal(res.canvasSelectedMarkerColor, res.canvasSelectedExpectedColor, 'Canvas selected marker must use the selected trace color');
    assert.equal(
      res.canvasSelectedPathColor,
      res.canvasSelectedExpectedColor,
      'Canvas selected path must use the selected trace color: ' + JSON.stringify(res.canvasPathStrokes),
    );
    assert.ok(res.paddingsDark.every((padding) => padding && padding !== '0px'), 'Dark menu rows must keep token padding');
    assert.ok(res.rowPaddingLight && res.rowPaddingLight !== '0px', 'Light menu rows must keep token padding');

    assert.ok(res.menuPadding && res.menuPadding !== '0px', 'Menu padding must be derived: ' + res.menuPadding);
    assert.ok(res.menuFont && (res.menuFont.includes('sans') || res.menuFont.includes('system-ui')), 'Menu font must be token-driven sans-serif: ' + res.menuFont);
    assert.ok(res.menuRadius && res.menuRadius !== '0px', 'Menu border radius must be token-driven: ' + res.menuRadius);
    assert.ok(res.menuBorder && res.menuBorder !== 'none' && res.menuBorder !== '', 'Menu border must be token-driven: ' + res.menuBorder);
    assert.ok(res.menuShadow && res.menuShadow !== 'none' && res.menuShadow !== '', 'Menu shadow must be token-driven: ' + res.menuShadow);

  } finally {
    await page?.close?.();
    await closeChromeSession(chromeSession);
    await server.close();
  }
});
