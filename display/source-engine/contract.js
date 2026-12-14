// Engine-neutral contract between the source hosts (source-viewer, sn-source-diff) and an optional source engine.
// A host renders with its built-in basic viewer until an engine loads, and keeps that viewer when loading fails.
// Node-safe: no browser globals at import time.
import { normalizeDiffData } from '../source-contract.js';

export const SOURCE_ENGINE_CONTRACT_VERSION = 'sn-source-engine-v1';

export const SOURCE_ENGINE_STATES = Object.freeze({
  basic: 'basic',
  loading: 'loading',
  ready: 'ready',
  failed: 'failed',
});

export const SOURCE_ENGINE_EVENTS = Object.freeze({
  state: 'sn-source-engine-state',
  selection: 'sn-source-selection-change',
  comment: 'sn-source-comment-request',
  navigate: 'sn-source-navigate',
});

/** What a navigation request asks the host for: a symbol's definition or its references. */
export const SOURCE_NAVIGATION_KINDS = Object.freeze([
  'definition',
  'references',
]);

export const SOURCE_VIEW_METHODS = Object.freeze([
  'setDocument',
  'getDocument',
  'isReadOnly',
  'revealLine',
  'setSelection',
  'getSelection',
  'setDecorations',
  'positionAt',
  'requestComment',
  'focus',
  'dispose',
]);

export const SOURCE_DIFF_METHODS = Object.freeze([
  'setDiff',
  'getLayout',
  'setLayout',
  'getChunks',
  'revealChunk',
  'requestComment',
  'focus',
  'dispose',
]);

export const SOURCE_DIFF_LAYOUTS = Object.freeze([
  'unified',
  'side-by-side',
]);

export const SOURCE_DIFF_SIDES = Object.freeze([
  'original',
  'modified',
]);

const DECORATION_KINDS = new Set([
  'diagnostic',
  'comment',
  'outdated-comment',
  'change',
  'match',
]);

const DIAGNOSTIC_SEVERITIES = new Set([
  'error',
  'warning',
  'info',
  'hint',
]);

function cleanString(value) {
  return value == null ? '' : String(value);
}

function toLineNumber(value) {
  let number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : null;
}

/**
 * @param {unknown} engine
 * @returns {boolean} whether the value implements the engine side of this contract
 */
export function isSourceEngine(engine) {
  let candidate = /** @type {any} */ (engine);
  return Boolean(candidate)
    && typeof candidate.id === 'string'
    && candidate.contract === SOURCE_ENGINE_CONTRACT_VERSION
    && typeof candidate.mountView === 'function'
    && typeof candidate.mountDiff === 'function';
}

/**
 * @param {unknown} handle
 * @param {readonly string[]} methods
 * @returns {string[]} the contract methods the handle lacks
 */
export function missingHandleMethods(handle, methods) {
  let candidate = /** @type {any} */ (handle);
  return methods.filter((name) => typeof candidate?.[name] !== 'function');
}

/**
 * Wraps an engine loader so every host shares one load. A failed load stays failed for the session: hosts keep
 * their basic viewer instead of retrying on every file.
 * @param {() => Promise<any> | any} load returns an engine or a module whose default export is an engine
 * @returns {() => Promise<any>}
 */
export function createSourceEngineLoader(load) {
  let pending = null;
  return () => {
    if (!pending) {
      pending = Promise.resolve()
        .then(load)
        .then((result) => {
          let engine = isSourceEngine(result) ? result : result?.default;
          if (!isSourceEngine(engine)) throw new Error(`Not a ${SOURCE_ENGINE_CONTRACT_VERSION} engine`);
          return engine;
        });
    }
    return pending;
  };
}

/**
 * @param {any} value
 * @returns {{ text: string, language: string, path: string, repository: string, revision: string }}
 */
export function normalizeSourceDocument(value = {}) {
  return {
    text: cleanString(value.text ?? value.content ?? value.raw),
    language: cleanString(value.language || value.lang || 'plain'),
    path: cleanString(value.path),
    repository: cleanString(value.repository),
    revision: cleanString(value.revision),
  };
}

/**
 * @param {any} value
 * @returns {{ startLine: number, endLine: number } | null}
 */
export function normalizeLineRange(value) {
  let startLine = toLineNumber(value?.startLine ?? value?.line);
  if (!startLine) return null;
  let endLine = toLineNumber(value?.endLine) || startLine;
  return {
    startLine: Math.min(startLine, endLine),
    endLine: Math.max(startLine, endLine),
  };
}

const IDENTIFIER_CHAR = /[\p{L}\p{N}_$]/u;

/**
 * The identifier that contains a column of a line, or ends right before it (a caret after a name).
 * @param {string} text line text
 * @param {number} column 1-based column
 * @returns {{ name: string, startColumn: number, endColumn: number } | null}
 */
export function symbolAt(text, column) {
  let line = cleanString(text);
  let index = Math.trunc(Number(column)) - 1;
  if (!Number.isInteger(index) || index < 0 || index > line.length) return null;
  if (!IDENTIFIER_CHAR.test(line[index] || '') && IDENTIFIER_CHAR.test(line[index - 1] || '')) index--;
  if (!IDENTIFIER_CHAR.test(line[index] || '')) return null;
  let start = index;
  let end = index + 1;
  while (start > 0 && IDENTIFIER_CHAR.test(line[start - 1])) start--;
  while (end < line.length && IDENTIFIER_CHAR.test(line[end])) end++;
  let name = line.slice(start, end);
  if (/^\p{N}/u.test(name)) return null;
  return {
    name,
    startColumn: start + 1,
    endColumn: end + 1,
  };
}

/**
 * A navigation request: the symbol at a document position, for the host to resolve (definition or references).
 * @param {any} document source document: path, repository, revision
 * @param {{ line: number, column: number, text: string } | null} position
 * @param {string} kind one of SOURCE_NAVIGATION_KINDS
 */
export function createNavigationRequest(document, position, kind) {
  let symbol = position ? symbolAt(position.text, position.column) : null;
  if (!symbol || !SOURCE_NAVIGATION_KINDS.includes(kind)) return null;
  return {
    kind,
    symbol: symbol.name,
    path: cleanString(document?.path),
    repository: cleanString(document?.repository),
    revision: cleanString(document?.revision),
    line: position.line,
    column: symbol.startColumn,
  };
}

/**
 * @param {unknown} list
 * @returns {Array<{ kind: string, startLine: number, endLine: number, severity: string, message: string, id: string }>}
 */
export function normalizeSourceDecorations(list) {
  if (!Array.isArray(list)) return [];
  let decorations = [];
  for (let item of list) {
    let range = normalizeLineRange(item);
    if (!range) continue;
    let kind = DECORATION_KINDS.has(item.kind) ? item.kind : 'diagnostic';
    decorations.push({
      kind,
      ...range,
      severity: DIAGNOSTIC_SEVERITIES.has(item.severity) ? item.severity : 'info',
      message: cleanString(item.message),
      id: cleanString(item.id),
    });
  }
  return decorations;
}

/**
 * Turns lint-style messages ({ line, severity: 1 | 2 | name, message, ruleId }) into diagnostic decorations.
 * @param {unknown} messages
 */
export function diagnosticsToDecorations(messages) {
  if (!Array.isArray(messages)) return [];
  return normalizeSourceDecorations(messages.map((message) => ({
    kind: 'diagnostic',
    startLine: message?.line,
    endLine: message?.endLine,
    severity: message?.severity === 2 ? 'error' : message?.severity === 1 ? 'warning' : message?.severity,
    message: message?.ruleId ? `${message.ruleId}: ${message.message}` : message?.message,
  })));
}

/**
 * The anchor of a comment request: what a review needs to place it again later.
 * @param {any} context host context: repository, revision, path
 * @param {any} request engine or control request: side, startLine, endLine, hunkIndex, hunkHeader
 */
export function createSourceAnchor(context = {}, request = {}) {
  let range = normalizeLineRange(request) || {
    startLine: null,
    endLine: null,
  };
  let hunkIndex = Number.isInteger(request.hunkIndex) && request.hunkIndex >= 0 ? request.hunkIndex : null;
  return {
    repository: cleanString(context.repository),
    revision: cleanString(context.revision),
    path: cleanString(request.path || context.path),
    side: SOURCE_DIFF_SIDES.includes(request.side) ? request.side : 'modified',
    startLine: range.startLine,
    endLine: range.endLine,
    hunkIndex,
    hunkHeader: cleanString(request.hunkHeader),
  };
}

/**
 * Normalized diff data with optional repository, revision and full texts; never null.
 * @param {any} value
 */
export function normalizeEngineDiff(value) {
  let diff = normalizeDiffData(value) || normalizeDiffData({});
  return {
    ...diff,
    repository: cleanString(value?.repository),
    revision: cleanString(value?.revision),
    originalRevision: cleanString(value?.originalRevision),
    originalText: typeof value?.originalText === 'string' ? value.originalText : null,
    modifiedText: typeof value?.modifiedText === 'string' ? value.modifiedText : null,
  };
}

/**
 * Two documents built from diff hunks, with the real line number and the hunk of every document line. An engine
 * that needs whole documents (a merge view) shows the hunks this way when the host has no full texts.
 * @param {any} diffData normalized diff data
 */
export function createDiffDocuments(diffData) {
  let original = [];
  let modified = [];
  let originalLines = [];
  let modifiedLines = [];
  let originalHunks = [];
  let modifiedHunks = [];
  let hunkStarts = [];
  (diffData?.hunks || []).forEach((hunk, hunkIndex) => {
    hunkStarts.push({
      index: hunkIndex,
      header: cleanString(hunk.header),
      originalLine: original.length + 1,
      modifiedLine: modified.length + 1,
    });
    for (let line of hunk.lines || []) {
      if (line.type !== 'addition') {
        original.push(cleanString(line.content));
        originalLines.push(line.originalLineNumber ?? null);
        originalHunks.push(hunkIndex);
      }
      if (line.type !== 'deletion') {
        modified.push(cleanString(line.content));
        modifiedLines.push(line.modifiedLineNumber ?? null);
        modifiedHunks.push(hunkIndex);
      }
    }
  });
  return {
    original: original.join('\n'),
    modified: modified.join('\n'),
    originalLines,
    modifiedLines,
    originalHunks,
    modifiedHunks,
    hunkStarts,
  };
}

/**
 * @param {any} diffData normalized diff data
 * @returns {Array<{ index: number, header: string, originalStart: number | null, modifiedStart: number | null, lineCount: number }>}
 */
export function listDiffChunks(diffData) {
  return (diffData?.hunks || []).map((hunk, index) => {
    let lines = hunk.lines || [];
    let firstOriginal = lines.find((line) => line.originalLineNumber != null);
    let firstModified = lines.find((line) => line.modifiedLineNumber != null);
    return {
      index,
      header: cleanString(hunk.header),
      originalStart: firstOriginal?.originalLineNumber ?? null,
      modifiedStart: firstModified?.modifiedLineNumber ?? null,
      lineCount: lines.length,
    };
  });
}

/**
 * @param {any} diffData normalized diff data
 * @param {string} side original or modified
 * @param {number} line real line number on that side
 * @returns {{ hunkIndex: number, hunkHeader: string } | null}
 */
export function findDiffHunk(diffData, side, line) {
  let key = side === 'original' ? 'originalLineNumber' : 'modifiedLineNumber';
  let hunks = diffData?.hunks || [];
  for (let index = 0; index < hunks.length; index++) {
    if ((hunks[index].lines || []).some((item) => item[key] === line)) {
      return {
        hunkIndex: index,
        hunkHeader: cleanString(hunks[index].header),
      };
    }
  }
  return null;
}

/**
 * The line range one hunk covers on one side.
 * @param {any} hunk
 * @param {string} side original or modified
 */
export function hunkLineRange(hunk, side = 'modified') {
  let key = side === 'original' ? 'originalLineNumber' : 'modifiedLineNumber';
  let numbers = (hunk?.lines || []).map((line) => line[key]).filter((value) => Number.isInteger(value));
  if (!numbers.length) return null;
  return {
    startLine: Math.min(...numbers),
    endLine: Math.max(...numbers),
  };
}
