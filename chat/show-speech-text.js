/**
 * Text for the voice. Lesson and show text is written for the screen: formulas, signs, gaps and markup are read
 * by a speech synthesiser by their names ("backslash", "underscore", "subscript two") or dropped. `prepareSpeech`
 * turns them into words in the language of the sentence, so the voice says what the caption shows.
 *
 * The caption keeps the original text. The result carries a map from a position in the spoken text back to the
 * position in the source, so the word highlight that follows the voice (`boundary` events) stays on the right word
 * even when a replacement changes the length ("H₂O" is spoken as "аш два о").
 *
 * An embedding product adds its own pronunciations through `dictionary` (whole-word replacements, applied first).
 */

const SUBSCRIPT = { '₀': '0', '₁': '1', '₂': '2', '₃': '3', '₄': '4', '₅': '5', '₆': '6', '₇': '7', '₈': '8', '₉': '9' };
const SUPERSCRIPT = { '⁰': '0', '¹': '1', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9' };

const WORDS = Object.freeze({
  ru: { blank: 'пропуск', equals: 'равно', or: 'или', over: 'делить на', angle: 'угол', triangle: 'треугольник', approx: 'примерно', times: 'умножить на', sq: 'в квадрате', cube: 'в кубе', minus: 'минус', plus: 'плюс', and: 'и' },
  en: { blank: 'blank', equals: 'equals', or: 'or', over: 'divided by', angle: 'angle', triangle: 'triangle', approx: 'about', times: 'times', sq: 'squared', cube: 'cubed', minus: 'minus', plus: 'plus', and: 'and' },
});

const RU_FORMULAS = [
  [/(?<![\p{L}\p{N}])H2O(?![\p{L}\p{N}])/gu, 'аш два о'],
  [/(?<![\p{L}\p{N}])CO2(?![\p{L}\p{N}])/gu, 'це о два'],
  [/(?<![\p{L}\p{N}])O2(?![\p{L}\p{N}])/gu, 'о два'],
  [/(?<![\p{L}\p{N}])H2(?![\p{L}\p{N}])/gu, 'аш два'],
  [/(?<![\p{L}\p{N}])pH(?![\p{L}\p{N}])/gu, 'пэ аш'],
];

const isRussian = (text) => /[а-яё]/i.test(text);

/** Text with, for each character, the index of the source character it came from. */
const start = (source) => ({ text: source, map: Array.from({ length: source.length }, (_, index) => index) });

/** Replaces every match of a global `pattern`; the replacement's characters map to the start of what they replace. */
function replace(state, pattern, replacer) {
  let text = '';
  let map = [];
  let last = 0;
  for (let match of state.text.matchAll(pattern)) {
    text += state.text.slice(last, match.index);
    map.push(...state.map.slice(last, match.index));
    let spoken = typeof replacer === 'function' ? replacer(...match) : replacer;
    let origin = state.map[match.index] ?? 0;
    text += spoken;
    for (let i = 0; i < spoken.length; i += 1) map.push(origin);
    last = match.index + match[0].length;
  }
  text += state.text.slice(last);
  map.push(...state.map.slice(last));
  return { text, map };
}

/**
 * @param {string} source
 * @param {{ dictionary?: Record<string, string> | Map<string, string> | null }} [options]
 * @returns {{ text: string, sourceIndex: (spokenIndex: number) => number }}
 */
export function prepareSpeech(source, { dictionary = null } = {}) {
  let original = String(source ?? '');
  let words = WORDS[isRussian(original) ? 'ru' : 'en'];
  let state = start(original);

  let entries = dictionary instanceof Map ? [...dictionary.entries()] : Object.entries(dictionary || {});
  if (entries.length) {
    let keys = entries.map(([key]) => key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).sort((a, b) => b.length - a.length);
    let lookup = new Map(entries);
    state = replace(state, new RegExp(`(?<![\\p{L}\\p{N}_])(${keys.join('|')})(?![\\p{L}\\p{N}_])`, 'gu'), (match) => lookup.get(match) ?? match);
  }

  let steps = [
    [/[₀-₉]/g, (ch) => SUBSCRIPT[ch]],
    [/²/g, ` ${words.sq}`],
    [/³/g, ` ${words.cube}`],
    [/[⁰¹⁴-⁹]/g, (ch) => SUPERSCRIPT[ch]],
    [/_{2,}/g, ` ${words.blank} `],
    [/(угол|углы|углов|углу|угла)\s+∠/giu, (_, word) => `${word} `],
    [/(треугольник\p{L}*)\s+[△▲]/giu, (_, word) => `${word} `],
    [/∠/g, `${words.angle} `],
    [/[△▲]/g, `${words.triangle} `],
    [/≈/g, ` ${words.approx} `],
    [/[×·]/g, ` ${words.times} `],
    [/÷/g, ` ${words.over} `],
    [/[→⇒➜➝]/g, ', '],
    [/\s=\s|=/g, ` ${words.equals} `],
    [/−/g, ` ${words.minus} `],
    [/\s\+\s|\+/g, ` ${words.plus} `],
    [/&/g, ` ${words.and} `],
  ];
  if (isRussian(original)) steps.push(...RU_FORMULAS);
  steps.push(
    // Between words a slash offers a choice; between numbers or single letters it divides.
    [/(?<=\p{L}{2})\s*\/\s*(?=\p{L}{2})/gu, ` ${words.or} `],
    [/(?<=[\p{L}\d])\s*\/\s*(?=[\p{L}\d])/gu, ` ${words.over} `],
    [/[\\/|`*#~^_]/g, ' '],
    [/[\p{Extended_Pictographic}️]/gu, ''],
    [/[—–]/g, ', '],
    // Whatever symbol is left would be read by its name: only letters, digits and ordinary punctuation stay.
    [/[^\p{L}\p{N}\s.,!?;:'"«»()%°-]/gu, ' '],
    [/\s+/g, ' '],
    [/\s+(?=[,.!?;:])/g, ''],
    [/^\s+|\s+$/g, ''],
  );
  for (let [pattern, replacement] of steps) state = replace(state, pattern, replacement);

  let { text, map } = state;
  return {
    text,
    sourceIndex: (spokenIndex) => {
      if (!map.length) return 0;
      let index = Math.max(0, Math.min(map.length - 1, Math.floor(Number(spokenIndex) || 0)));
      return map[index];
    },
  };
}

/** The spoken text alone, for callers that do not follow the highlight. */
export function speakableText(source, options) {
  return prepareSpeech(source, options).text;
}

export default prepareSpeech;
