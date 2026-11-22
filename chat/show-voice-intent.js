const HUNDREDS = Object.freeze({
  сто: 100,
  двести: 200,
  триста: 300,
  hundred: 100,
});

const TENS = Object.freeze({
  двадцать: 20,
  тридцать: 30,
  сорок: 40,
  пятьдесят: 50,
  шестьдесят: 60,
  семьдесят: 70,
  восемьдесят: 80,
  девяносто: 90,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
});

const UNITS = Object.freeze({
  ноль: 0,
  нуль: 0,
  один: 1,
  одна: 1,
  два: 2,
  две: 2,
  три: 3,
  четыре: 4,
  пять: 5,
  шесть: 6,
  семь: 7,
  восемь: 8,
  девять: 9,
  десять: 10,
  одиннадцать: 11,
  двенадцать: 12,
  тринадцать: 13,
  четырнадцать: 14,
  пятнадцать: 15,
  шестнадцать: 16,
  семнадцать: 17,
  восемнадцать: 18,
  девятнадцать: 19,
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
});

const DEFAULT_INTENT_RULES = Object.freeze([
  {
    intent: 'stop',
    phrases: ['стоп', 'пауза', 'остановись', 'остановить', 'хватит', 'подожди', 'stop', 'pause'],
  },
  {
    intent: 'repeat',
    phrases: ['повтори', 'повторить', 'еще раз', 'скажи снова', 'не расслышал', 'не услышал', 'repeat', 'say again'],
  },
  {
    intent: 'help',
    phrases: ['помоги', 'помогите', 'помощь', 'подскажи', 'подсказка', 'не понял', 'не знаю', 'сложно', 'help', 'hint', 'i dont know', 'i don t know'],
  },
  {
    intent: 'prev',
    phrases: ['назад', 'предыдущий', 'предыдущий шаг', 'вернись', 'back', 'previous'],
  },
  {
    intent: 'next',
    phrases: ['дальше', 'следующий', 'следующий шаг', 'вперед', 'продолжай', 'продолжить', 'готово', 'next', 'continue'],
  },
  {
    intent: 'start',
    phrases: ['начни', 'начать', 'старт', 'поехали', 'давай', 'включай', 'start', 'begin'],
  },
]);

/**
 * @param {string} raw
 * @returns {string}
 */
function cleanText(raw) {
  return String(raw || '')
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * @param {string} text
 * @param {string} phrase
 * @returns {boolean}
 */
function hasPhrase(text, phrase) {
  if (!text || !phrase) return false;
  let escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  let re = new RegExp(`(?:^|\\s)${escaped}(?=$|\\s)`, 'u');
  return re.test(text);
}

/**
 * @param {string} cleaned
 * @param {string} phrase
 * @returns {boolean}
 */
function hasNegatedPhrase(cleaned, phrase) {
  let cleanPhrase = cleanText(phrase);
  if (!cleanPhrase) return false;
  let negators = ['не', 'без', 'not', 'no', 'without'];
  return negators.some((neg) => hasPhrase(cleaned, `${neg} ${cleanPhrase}`));
}

/**
 * @param {string} rawText
 * @returns {Array<number>}
 */
export function normalizeRussianNumbers(rawText) {
  let cleaned = cleanText(rawText);
  if (!cleaned) return [];
  let tokens = cleaned.split(' ');
  let found = [];

  for (let i = 0; i < tokens.length; i++) {
    let token = tokens[i];
    if (/^\d+$/.test(token)) {
      found.push(Number(token));
      continue;
    }

    let total = 0;
    let matched = false;
    let cursor = i;

    if (Object.hasOwn(HUNDREDS, tokens[cursor])) {
      total += HUNDREDS[tokens[cursor]];
      matched = true;
      cursor += 1;
    }

    if (cursor < tokens.length && Object.hasOwn(TENS, tokens[cursor])) {
      total += TENS[tokens[cursor]];
      matched = true;
      cursor += 1;
    }

    if (cursor < tokens.length && Object.hasOwn(UNITS, tokens[cursor])) {
      let unitVal = UNITS[tokens[cursor]];
      if (!matched || unitVal < 10 || (total >= 100 && total % 100 === 0)) {
        total += unitVal;
        matched = true;
        cursor += 1;
      }
    }

    if (matched) {
      found.push(total);
      i = cursor - 1;
    }
  }

  return found;
}

/**
 * @param {string} cleaned
 * @param {Record<string, Record<string, Array<string>>>} slotDefs
 * @returns {Record<string, string>}
 */
function extractSlots(cleaned, slotDefs) {
  let extracted = {};
  for (let [slotName, valueMap] of Object.entries(slotDefs || {})) {
    for (let [canonical, aliases] of Object.entries(valueMap || {})) {
      let aliasList = Array.isArray(aliases) ? aliases : [canonical];
      let hit = aliasList.find((alias) => {
        let needle = cleanText(alias);
        return needle && hasPhrase(cleaned, needle) && !hasNegatedPhrase(cleaned, needle);
      });
      if (hit) {
        extracted[slotName] = canonical;
        break;
      }
    }
  }
  return extracted;
}

/**
 * @param {string} transcript
 * @param {{
 *   options?: Array<{ id: string, label?: string }>,
 *   mode?: string,
 *   slots?: Record<string, Record<string, Array<string>>>,
 *   expectedIntent?: string,
 * }} [context]
 * @returns {{ intent: string, value?: string, number?: number, slots?: Record<string, string>, raw: string }}
 */
export function matchVoiceIntent(transcript, context = {}) {
  let raw = String(transcript || '').trim();
  let cleaned = cleanText(raw);
  if (!cleaned) return { intent: 'unknown', raw };

  for (let rule of DEFAULT_INTENT_RULES) {
    if (rule.phrases.some((phrase) => hasPhrase(cleaned, phrase))) {
      return { intent: rule.intent, raw };
    }
  }

  let numbers = normalizeRussianNumbers(cleaned);
  let options = Array.isArray(context.options) ? context.options : [];
  let slots = context.slots ? extractSlots(cleaned, context.slots) : {};

  if (Object.keys(slots).length > 0 && context.expectedIntent) {
    return {
      intent: context.expectedIntent,
      slots,
      value: Object.values(slots)[0],
      number: numbers[0],
      raw,
    };
  }

  for (let opt of options) {
    let idText = cleanText(opt.id);
    let labelText = cleanText(opt.label || '');
    if (
      (idText && hasPhrase(cleaned, idText))
      || (labelText && hasPhrase(cleaned, labelText))
    ) {
      let numFromId = Number(opt.id);
      return {
        intent: 'answer',
        value: opt.id,
        number: Number.isFinite(numFromId) ? numFromId : numbers[0],
        ...(Object.keys(slots).length ? { slots } : {}),
        raw,
      };
    }
  }

  if (numbers.length > 0) {
    let primary = numbers[0];
    let matchedOpt = options.find((opt) => Number(opt.id) === primary);
    if (matchedOpt) {
      return {
        intent: 'answer',
        value: matchedOpt.id,
        number: primary,
        raw,
      };
    }
    if (context.mode === 'assess' || context.mode === 'practice') {
      return {
        intent: 'answer',
        value: String(primary),
        number: primary,
        raw,
      };
    }
  }

  if (Object.keys(slots).length > 0) {
    return {
      intent: 'answer',
      slots,
      value: Object.values(slots)[0],
      raw,
    };
  }

  return { intent: 'unknown', raw };
}

export default matchVoiceIntent;
