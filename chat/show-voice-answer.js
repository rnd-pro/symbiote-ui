/**
 * Spoken answers, the way a person would give them to a voice agent. The learner does not read the option out
 * word for word: they say "yeah", "I think it is chess", "not tennis, chess", or mispronounce a word and the
 * recogniser hears a near one. `matchAnswer` finds the option they meant, or says that it could not tell which
 * of two they meant, or that nothing matched, so the caller can answer like a conversation partner and not like
 * a form.
 *
 * An option is matched by its label and by any number of alternative phrasings (`aliases`). In a lesson text the
 * alternatives follow the label, separated by `~` (a `|` would split the option line): `Yes, I do ~ yeah ~ sure ~ of course`
 * (`splitOptionLabel`). Matching is done on words, not letters: fillers ("um", "well", "I think") and
 * punctuation are dropped, contractions are opened, number words become digits, a whole phrase beats a near one,
 * a near word (one slip in a word of four letters or more, two in a long one) is accepted at a lower score, and a negated option
 * ("not tennis") is not chosen.
 *
 * `shuffleOptions` gives a different order each time, `createPhrasePicker` picks a conversational line without
 * repeating the one it said last.
 */

const NEGATIONS = new Set(['not', 'no', 'never', 'neither', 'не', 'нет', 'ни', 'без']);

const FILLERS = new Set([
  'um', 'uh', 'uhm', 'umm', 'er', 'erm', 'hmm', 'hm', 'well', 'so', 'okay', 'ok', 'like', 'just', 'actually', 'maybe',
  'probably', 'please', 'the', 'think', 'guess', 'say', 'would', 'ну', 'эм', 'эээ', 'это', 'типа', 'наверное', 'пожалуй',
  'вроде', 'может', 'пожалуйста', 'значит', 'так', 'думаю', 'кажется', 'скажу',
]);

const CONTRACTIONS = [
  [/won't/g, 'will not'], [/can't/g, 'can not'], [/cannot/g, 'can not'], [/n't/g, ' not'], [/'m\b/g, ' am'],
  [/'re\b/g, ' are'], [/'ve\b/g, ' have'], [/'ll\b/g, ' will'], [/'d\b/g, ' would'], [/'s\b/g, ' is'],
];

const NUMBER_WORDS = Object.freeze({
  zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: '10',
  ноль: '0', один: '1', одна: '1', два: '2', две: '2', три: '3', четыре: '4', пять: '5', шесть: '6', семь: '7',
  восемь: '8', девять: '9', десять: '10', одиннадцать: '11', двенадцать: '12',
});

/**
 * @param {string} text
 * @returns {{ words: string[], soft: Set<number> }} lower-case words: no punctuation, contractions opened, numbers as
 *   digits; `soft` marks the "no" / "нет" that stand before a comma ("нет, два ампера"): a reply to a thought, not a
 *   negation of the next word.
 */
function parse(text) {
  let value = String(text ?? '').toLowerCase().replace(/[’‘`´]/g, "'").replace(/ё/g, 'е');
  for (let [pattern, replacement] of CONTRACTIONS) value = value.replace(pattern, replacement);
  let words = [];
  let soft = new Set();
  for (let piece of value.split(/\s+/)) {
    let parts = piece.replace(/[^\p{L}\p{N}]/gu, ' ').split(' ').filter(Boolean);
    let isSoft = parts.length === 1 && (parts[0] === 'no' || parts[0] === 'нет') && /[,;:.…!—–-]$/.test(piece);
    for (let part of parts) {
      if (isSoft) soft.add(words.length);
      words.push(NUMBER_WORDS[part] ?? part);
    }
  }
  return { words, soft };
}

/** @param {string} text @returns {string[]} lower-case words: no punctuation, contractions opened, numbers as digits */
export function tokenize(text) {
  return parse(text).words;
}

/** The words that carry the meaning: fillers are dropped unless that would leave nothing. */
function contentWords(tokens) {
  let kept = tokens.filter((word) => !FILLERS.has(word));
  return kept.length ? kept : tokens;
}

/** What was heard, as content words, with the positions of the soft "no". */
function hearing(text) {
  let { words, soft } = parse(text);
  let keep = words.map((word) => !FILLERS.has(word));
  if (!keep.some(Boolean)) keep = words.map(() => true);
  let heard = [];
  let heardSoft = new Set();
  words.forEach((word, index) => {
    if (!keep[index]) return;
    if (soft.has(index)) heardSoft.add(heard.length);
    heard.push(word);
  });
  return { heard, soft: heardSoft };
}

function distance(a, b) {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > 2) return 3;
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    let row = [i];
    for (let j = 1; j <= b.length; j += 1) {
      row[j] = Math.min(previous[j] + 1, row[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    previous = row;
  }
  return previous[b.length];
}

/** How many slips a word of this length may have and still count as heard: none for short words. */
const tolerance = (word) => (word.length >= 7 ? 2 : word.length >= 4 ? 1 : 0);

/** 1 for the same word, 0.6 for a near one, 0 otherwise. */
function wordScore(heard, wanted) {
  if (heard === wanted) return 1;
  let slips = distance(heard, wanted);
  return slips > 0 && slips <= Math.min(tolerance(heard), tolerance(wanted)) ? 0.6 : 0;
}

/**
 * @param {string} label the label as written in the lesson, alternatives after `~`
 * @returns {{ label: string, aliases: string[] }}
 */
export function splitOptionLabel(label) {
  let [shown, ...aliases] = String(label ?? '').split('~').map((part) => part.trim());
  return { label: shown || '', aliases: aliases.filter(Boolean) };
}

/** The phrasings of one option: its label, its alternatives, and each comma-separated part of the label. */
function variantsOf(option) {
  let { label, aliases } = splitOptionLabel(option.label);
  let phrases = [label, ...aliases, ...(option.aliases || [])];
  for (let part of label.split(/[,;]/)) phrases.push(part);
  phrases.push(String(option.id ?? ''));
  return [...new Set(phrases.map((phrase) => contentWords(tokenize(phrase))).filter((words) => words.length))];
}

/** Best score of a phrasing in what was heard, and where it was found. */
function scoreVariant(variant, heard) {
  let used = new Set();
  let total = 0;
  let first = -1;
  let last = -1;
  for (let word of variant) {
    let found = { score: 0, index: -1 };
    for (let index = 0; index < heard.length; index += 1) {
      if (used.has(index)) continue;
      let score = wordScore(heard[index], word);
      if (score > found.score) found = { score, index };
    }
    if (found.index >= 0) used.add(found.index);
    total += found.score;
    if (found.index >= 0 && (first < 0 || found.index < first)) first = found.index;
    if (found.index > last) last = found.index;
  }
  // A longer phrasing that is fully heard says more than a short one: it wins over a shared word.
  return { score: total / variant.length, at: first, end: last, weight: variant.length };
}

/** A negation just before ("not tennis") or right after ("I do not") the heard words rules the option out, unless the phrasing itself is negative. */
function negated(variant, heard, soft, at, end) {
  if (at < 0 || variant.some((word) => NEGATIONS.has(word))) return false;
  return (NEGATIONS.has(heard[at - 1]) && !soft.has(at - 1)) || (NEGATIONS.has(heard[end + 1]) && !soft.has(end + 1));
}

/**
 * @param {string} transcript what the learner said
 * @param {Array<{ id: string, label: string, aliases?: string[] }>} options
 * @param {{ threshold?: number, margin?: number }} [settings]
 * @returns {{ status: 'match', option: object, score: number } | { status: 'ambiguous', options: object[] } | { status: 'none' }}
 */
export function matchAnswer(transcript, options, { threshold = 0.58, margin = 0.1 } = {}) {
  let { heard, soft } = hearing(transcript);
  if (!heard.length || !options?.length) return { status: 'none' };

  let scored = [];
  for (let option of options) {
    let best = { score: 0, weight: 0 };
    for (let variant of variantsOf(option)) {
      let result = scoreVariant(variant, heard);
      if (negated(variant, heard, soft, result.at, result.end)) continue;
      if (result.score > best.score || (result.score === best.score && result.weight > best.weight)) best = result;
    }
    if (best.score >= threshold) scored.push({ option, score: best.score, weight: best.weight });
  }
  if (!scored.length) return { status: 'none' };

  scored.sort((a, b) => b.score - a.score || b.weight - a.weight);
  let [top, next] = scored;
  if (next && top.score - next.score < margin && top.weight <= next.weight) {
    return { status: 'ambiguous', options: scored.filter((item) => top.score - item.score < margin).map((item) => item.option) };
  }
  return { status: 'match', option: top.option, score: top.score };
}

/**
 * A new order of the options, never the one that was shown last (when there is more than one option).
 *
 * @template T
 * @param {T[]} options
 * @param {{ random?: () => number, previous?: string[], key?: (option: T) => string }} [settings]
 * @returns {T[]}
 */
export function shuffleOptions(options, { random = Math.random, previous = [], key = (option) => String(option?.id) } = {}) {
  let result = [...options];
  if (result.length < 2) return result;
  let sameAsBefore = (list) => previous.length === list.length && list.every((option, index) => key(option) === previous[index]);
  for (let attempt = 0; attempt < 8; attempt += 1) {
    for (let i = result.length - 1; i > 0; i -= 1) {
      let j = Math.floor(random() * (i + 1));
      [result[i], result[j]] = [result[j], result[i]];
    }
    if (!sameAsBefore(result)) return result;
  }
  // Out of luck with the random numbers: rotate by one, which always differs.
  return [...result.slice(1), result[0]];
}

/**
 * Picks a line from a pool without saying the same line twice in a row.
 *
 * @param {Record<string, string[]>} pools
 * @param {() => number} [random]
 * @returns {(name: string) => string}
 */
export function createPhrasePicker(pools, random = Math.random) {
  let last = new Map();
  return (name) => {
    let pool = pools[name] || [];
    if (!pool.length) return '';
    let candidates = pool.length > 1 ? pool.filter((line) => line !== last.get(name)) : pool;
    let line = candidates[Math.floor(random() * candidates.length)];
    last.set(name, line);
    return line;
  };
}
