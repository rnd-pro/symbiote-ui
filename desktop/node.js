// Node helpers for a local service that a desktop shell, an agent or a second launch work with: stop when the shell
// that started it is gone, announce itself so others find it, and keep one secret per user across restarts.

import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** The variable the `symbiote-desktop` shell sets to its own pid in the services it starts. */
export const PARENT_PID_ENV = 'SYMBIOTE_DESKTOP_PARENT_PID';

const WATCH_MS = 2000;

/**
 * @param {number} pid
 */
function running(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

/**
 * Calls `onGone` once the parent process has exited (a shell killed without stopping its services).
 *
 * @param {Object} options
 * @param {() => void} options.onGone
 * @param {string | number} [options.pid] default: the PARENT_PID_ENV variable; nothing is watched without one
 * @returns {() => void} stops watching
 */
export function watchParentProcess({ onGone, pid = process.env[PARENT_PID_ENV] }) {
  let parent = Number(pid);
  if (!parent) return () => {};
  let timer = setInterval(() => {
    if (running(parent)) return;
    clearInterval(timer);
    onGone();
  }, WATCH_MS);
  timer.unref();
  return () => clearInterval(timer);
}

/**
 * @template {Record<string, unknown>} T
 * @typedef {T & { pid: number, started: string }} ServiceEntry
 */

/**
 * Writes this process's entry to `dir` (readable by this user only); the returned function removes it. Keep secrets
 * out of the entry: other tools read it.
 *
 * @template {{ url: string }} T
 * @param {Object} options
 * @param {string} options.dir
 * @param {T} options.entry
 * @returns {() => void}
 */
export function announceService({ dir, entry }) {
  mkdirSync(dir, {
    recursive: true,
    mode: 0o700,
  });
  let file = join(dir, `${process.pid}-${new URL(entry.url).port}.json`);
  writeFileSync(file, JSON.stringify({
    pid: process.pid,
    started: new Date().toISOString(),
    ...entry,
  }, null, 2), {
    mode: 0o600,
  });
  chmodSync(file, 0o600);
  return () => rmSync(file, {
    force: true,
  });
}

/**
 * The announced services whose process still runs, newest first.
 *
 * @param {string} dir
 * @returns {ServiceEntry<Record<string, any>>[]}
 */
export function readServices(dir) {
  let names;
  try {
    names = readdirSync(dir).filter((name) => name.endsWith('.json'));
  } catch {
    return [];
  }
  let entries = [];
  for (let name of names) {
    try {
      let entry = JSON.parse(readFileSync(join(dir, name), 'utf8'));
      if (running(entry.pid)) entries.push(entry);
    } catch {
      // A file being written or removed right now.
    }
  }
  return entries.sort((first, second) => second.started.localeCompare(first.started));
}

/**
 * @param {{ service: string, account: string, label: string }} item
 */
function keychainStore({ service, account, label }) {
  return {
    read: () => {
      try {
        return execFileSync('security', ['find-generic-password', '-s', service, '-a', account, '-w'], {
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'ignore'],
        }).trim() || null;
      } catch {
        return null;
      }
    },
    /** @param {string} secret */
    write: (secret) => execFileSync('security', ['add-generic-password', '-U', '-s', service, '-a', account, '-l', label, '-w', secret], {
      stdio: 'ignore',
    }),
  };
}

/**
 * @param {string} file
 */
function fileStore(file) {
  return {
    read: () => (existsSync(file) ? readFileSync(file, 'utf8').trim() || null : null),
    /** @param {string} secret */
    write: (secret) => {
      mkdirSync(dirname(file), {
        recursive: true,
        mode: 0o700,
      });
      writeFileSync(file, `${secret}\n`, {
        mode: 0o600,
      });
      chmodSync(file, 0o600);
    },
  };
}

/**
 * One random secret per user, kept across restarts: in the macOS login Keychain (a generic password), elsewhere in
 * `file`, readable by this user only. Made and stored on first use.
 *
 * @param {Object} options
 * @param {string} options.service Keychain service name
 * @param {string} options.account Keychain account
 * @param {string} options.label Keychain item label
 * @param {string} options.file the file used without a Keychain
 * @param {string} [options.override] a value that replaces the stored one (for example from an environment variable)
 * @param {boolean} [options.create] false only reads
 * @returns {string | null}
 */
export function localSecret({ service, account, label, file, override, create = true }) {
  if (override) return override;
  let store = process.platform === 'darwin' ? keychainStore({
    service,
    account,
    label,
  }) : fileStore(file);
  let secret = store.read();
  if (secret || !create) return secret;
  secret = randomBytes(24).toString('hex');
  store.write(secret);
  return secret;
}
