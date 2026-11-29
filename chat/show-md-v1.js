/**
 * ShowMD v1 scene parser.
 *
 * One `.show.md` file is one scene. Its frontmatter declares `showmd: v1`. Commands sit inside the narration, at the
 * word they belong to:
 *
 *   `<!-- @intent target [argument] [key:value ...] [policy:required|optional] -->`   point cue, on the next word
 *   `<!-- @select target [as:underline] [key:value ...] -->phrase<!-- /select -->`      range cue, on the phrase
 *
 * `key:value` tokens other than `policy:` and `as:` are refinements (`safe:`, `frames:`, `marker:` and so on). They
 * are returned as `options`; a value with spaces is quoted (`text:"two words"`). Which keys an intent accepts is the
 * caller's to check.
 *
 * This module is syntax only. It returns the spoken words, the cue anchors and the errors with file line numbers.
 * Target resolution, media modes, action names and the gesture budget belong to the caller, because they depend on
 * the runtime and on the content. The legacy lesson format (`show-md-parser.js`) is a separate grammar and is not
 * read here.
 */

export const SHOWMD_V1_VERSION = 'v1';
export const SHOWMD_V1_INTENTS = Object.freeze(['go', 'show', 'mark', 'do', 'media', 'select']);
export const SHOWMD_V1_POLICIES = Object.freeze(['required', 'optional']);
export const SHOWMD_V1_UNDERLINE = 'as:underline';

const SCENE_HEADING_RE = /^##\s+\[([^\]|]+?)\s*(?:\|([^\]]*))?\]\s*(.*)$/u;
const COMMENT_RE = /<!--([\s\S]*?)-->/gu;
const OPTION_RE = /^([a-z][a-zA-Z-]*):(?:"([^"]+)"|([^"\s]\S*))$/u;
const TOKEN_RE = /[a-z][a-zA-Z-]*:"[^"]*"|\S+/gu;

/**
 * @typedef {{ line: number, message: string }} ShowMdV1Error
 * @typedef {{
 *   intent: string,
 *   target: string,
 *   argument: string | undefined,
 *   policy: string | undefined,
 *   options: Record<string, string>,
 *   wordIndex: number,
 *   endWordIndex: number | null,
 *   line: number,
 * }} ShowMdV1Anchor
 */

/**
 * @param {string} source
 * @returns {{ frontmatter: Record<string, string>, bodyStartLine: number, errors: ShowMdV1Error[] }}
 */
function readFrontmatter(source) {
  const lines = source.split('\n');
  const errors = [];
  const frontmatter = {};
  if (lines[0]?.trim() !== '---') {
    errors.push({ line: 1, message: 'missing frontmatter: the file must start with "---"' });
    return { frontmatter, bodyStartLine: 0, errors };
  }
  for (let index = 1; index < lines.length; index += 1) {
    const line = lines[index].trim();
    if (line === '---') return { frontmatter, bodyStartLine: index + 1, errors };
    const match = /^([a-zA-Z][a-zA-Z0-9_-]*):\s*(.*)$/u.exec(line);
    if (match) frontmatter[match[1]] = match[2].trim();
  }
  errors.push({ line: 1, message: 'frontmatter is not closed by "---"' });
  return { frontmatter, bodyStartLine: lines.length, errors };
}

/**
 * Parses the body of a v1 scene. Words are whitespace-separated tokens of the narration with comments removed.
 * @param {string} text the whole file
 * @returns {{
 *   frontmatter: Record<string, string>,
 *   scene: null | {
 *     id: string,
 *     mode: string,
 *     title: string,
 *     heading: number,
 *     audio: { path: string, line: number } | null,
 *     align: { path: string, line: number } | null,
 *     words: Array<{ text: string, line: number }>,
 *     anchors: ShowMdV1Anchor[],
 *   },
 *   errors: ShowMdV1Error[],
 * }}
 */
export function parseShowMdV1(text) {
  const source = String(text ?? '').replace(/\r\n/gu, '\n');
  const { frontmatter, bodyStartLine, errors } = readFrontmatter(source);
  if (frontmatter.showmd !== SHOWMD_V1_VERSION) {
    errors.push({
      line: 1,
      message: `frontmatter must declare showmd: ${SHOWMD_V1_VERSION} (found "${frontmatter.showmd ?? ''}")`,
    });
    return { frontmatter, scene: null, errors };
  }

  const lines = source.split('\n');
  const state = {
    scene: null,
    openSelect: null,
    headings: 0,
  };

  for (let index = bodyStartLine; index < lines.length; index += 1) {
    const lineNo = index + 1;
    const line = lines[index].trim();
    if (!line) continue;
    if (line.startsWith('##')) {
      state.headings += 1;
      if (state.headings > 1) {
        errors.push({ line: lineNo, message: 'a v1 file holds exactly one scene' });
        break;
      }
      const heading = parseHeading(line, lineNo);
      if (!heading) {
        errors.push({ line: lineNo, message: 'scene heading must be "## [id | mode=...] title"' });
        continue;
      }
      state.scene = {
        id: heading.id,
        mode: heading.mode,
        title: heading.title,
        heading: lineNo,
        audio: null,
        align: null,
        words: [],
        anchors: [],
      };
      continue;
    }
    if (!state.scene) {
      // Lines before the scene heading are the file title and other prose; they are not narration.
      continue;
    }
    if (line.startsWith('@audio ')) {
      state.scene.audio = { path: line.slice('@audio '.length).trim(), line: lineNo };
      continue;
    }
    if (line.startsWith('@align ')) {
      state.scene.align = { path: line.slice('@align '.length).trim(), line: lineNo };
      continue;
    }
    parseNarrationLine(line, lineNo, state, errors);
  }

  if (!state.scene) {
    errors.push({ line: bodyStartLine + 1, message: 'the file has no scene heading "## [id | …]"' });
    return { frontmatter, scene: null, errors };
  }
  if (state.openSelect) {
    errors.push({ line: state.openSelect.line, message: '@select is not closed by /select' });
  }
  const { scene } = state;
  if (!scene.words.length) {
    errors.push({ line: scene.heading, message: `scene "${scene.id}" has no narration` });
  }
  for (const anchor of scene.anchors) {
    if (anchor.wordIndex >= scene.words.length) {
      errors.push({ line: anchor.line, message: `@${anchor.intent} has no spoken word after it` });
    }
  }
  return { frontmatter, scene, errors: errors.sort((a, b) => a.line - b.line) };
}

/**
 * @param {string} line
 * @param {number} lineNo
 * @returns {{ id: string, mode: string, title: string } | null}
 */
function parseHeading(line, lineNo) {
  const match = SCENE_HEADING_RE.exec(line);
  if (!match) return null;
  const id = match[1].trim();
  if (!id) return null;
  let mode = 'read';
  for (const part of String(match[2] || '').split('|')) {
    const [key, value] = part.split('=').map((token) => token.trim());
    if (key === 'mode' && value) mode = value;
  }
  return { id, mode, title: match[3].trim() || id, line: lineNo };
}

/**
 * @param {string} line
 * @param {number} lineNo
 * @param {{ scene: any, openSelect: any }} state
 * @param {ShowMdV1Error[]} errors
 */
function parseNarrationLine(line, lineNo, state, errors) {
  let last = 0;
  COMMENT_RE.lastIndex = 0;
  let match;
  while ((match = COMMENT_RE.exec(line))) {
    addSpeech(line.slice(last, match.index), lineNo, state.scene, errors);
    handleCommand(match[1].trim(), lineNo, state, errors);
    last = COMMENT_RE.lastIndex;
  }
  addSpeech(line.slice(last), lineNo, state.scene, errors);
}

/**
 * @param {string} text
 * @param {number} lineNo
 * @param {any} scene
 * @param {ShowMdV1Error[]} errors
 */
function addSpeech(text, lineNo, scene, errors) {
  if (text.includes('<!--') || text.includes('-->')) {
    errors.push({ line: lineNo, message: 'malformed comment: "<!--" and "-->" must be on the same line' });
    return;
  }
  for (const word of text.split(/\s+/u).filter(Boolean)) {
    scene.words.push({ text: word, line: lineNo });
  }
}

/**
 * Argument grammar from docs/showmd-format.md, section 2: go and show take none; mark and select take only
 * as:underline; do and media require one. The value of do's action and media's mode is the caller's to check.
 * @returns {string} an error message, or '' when the argument is allowed
 */
function checkArgument(intent, argument) {
  if (argument === undefined) {
    if (intent === 'do') return '@do needs an action';
    if (intent === 'media') return '@media needs a mode';
    return '';
  }
  if (intent === 'go' || intent === 'show') return `@${intent} takes no argument`;
  if (intent === 'mark' || intent === 'select') {
    return argument === SHOWMD_V1_UNDERLINE ? '' : `@${intent} argument must be ${SHOWMD_V1_UNDERLINE}`;
  }
  return '';
}

/**
 * @param {string} body the text between `<!--` and `-->`, trimmed
 * @param {number} lineNo
 * @param {{ scene: any, openSelect: any }} state
 * @param {ShowMdV1Error[]} errors
 */
function handleCommand(body, lineNo, state, errors) {
  const { scene } = state;
  if (body === '/select') {
    const open = state.openSelect;
    if (!open) {
      errors.push({ line: lineNo, message: 'orphan /select without an open @select' });
      return;
    }
    state.openSelect = null;
    open.endWordIndex = scene.words.length;
    if (open.endWordIndex <= open.wordIndex) {
      errors.push({ line: open.line, message: '@select phrase is empty' });
      return;
    }
    scene.anchors.push(open);
    return;
  }
  if (!body.startsWith('@')) {
    errors.push({ line: lineNo, message: `malformed comment "<!-- ${body} -->": expected @intent or /select` });
    return;
  }
  const parts = body.slice(1).match(TOKEN_RE) || [];
  const [intent, target, ...rest] = parts;
  if (!SHOWMD_V1_INTENTS.includes(intent)) {
    errors.push({ line: lineNo, message: `unknown intent "@${intent || ''}"` });
    return;
  }
  if (!target) {
    errors.push({ line: lineNo, message: `@${intent} needs a target` });
    return;
  }
  let policy;
  const positional = [];
  const options = {};
  for (const token of rest) {
    const option = OPTION_RE.exec(token);
    if (!option || option[1] === 'as') {
      positional.push(token);
      continue;
    }
    const [, key, quotedValue, plainValue] = option;
    const value = quotedValue ?? plainValue;
    if (key === 'policy') {
      if (policy !== undefined) {
        errors.push({ line: lineNo, message: `@${intent} takes at most one policy:` });
        return;
      }
      policy = value;
      continue;
    }
    if (Object.hasOwn(options, key)) {
      errors.push({ line: lineNo, message: `@${intent} repeats ${key}:` });
      return;
    }
    options[key] = value;
  }
  if (positional.length > 1) {
    errors.push({ line: lineNo, message: `@${intent} takes at most one argument` });
    return;
  }
  if (policy !== undefined && !SHOWMD_V1_POLICIES.includes(policy)) {
    errors.push({ line: lineNo, message: `unknown policy "${policy}"` });
    return;
  }
  const argument = positional[0];
  const argumentError = checkArgument(intent, argument);
  if (argumentError) {
    errors.push({ line: lineNo, message: argumentError });
    return;
  }
  const cue = {
    intent,
    target,
    argument,
    policy,
    options,
    wordIndex: scene.words.length,
    endWordIndex: null,
    line: lineNo,
  };
  if (intent === 'select') {
    if (state.openSelect) {
      errors.push({
        line: lineNo,
        message: `nested @select (outer @select opened at line ${state.openSelect.line})`,
      });
      return;
    }
    state.openSelect = cue;
    return;
  }
  scene.anchors.push(cue);
}
