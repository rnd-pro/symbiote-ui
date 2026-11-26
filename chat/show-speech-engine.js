import { prepareSpeech } from './show-speech-text.js';

const WORD_BASE_MS = 210;
const WORD_LETTER_MS = 44.5;
const SENTENCE_PAUSE_MS = 280;
const COMMA_PAUSE_MS = 250;
const VOICE_WAIT_MS = 800;
/** A digit is about this many letters of a number word ("2026" is "две тысячи двадцать шесть"). */
const SPOKEN_LETTERS_PER_DIGIT = 4.5;

const LETTER_RE = /[\p{L}\p{N}]/gu;
const SENTENCE_END_RE = /[.!?…]+["»”')\]]*$/u;
const COMMA_END_RE = /[,;:—–-]["»”')\]]*$/u;

const PREFERRED_VOICE_MAP = Object.freeze({
  ru: [
    'google русский',
    'google russian',
    'microsoft svetlana',
    'microsoft dmitry',
    'microsoft irina',
    'microsoft pavel',
    'yuri',
    'юрий',
    'katya',
    'катя',
    'milena',
    'милена',
  ],
  en: [
    'google us english',
    'google uk english',
    'microsoft aria',
    'microsoft guy',
    'samantha',
    'daniel',
    'alex',
  ],
});

/**
 * @param {string} rawLang
 * @returns {string}
 */
function normalizeLang(rawLang) {
  return String(rawLang || '').trim().toLowerCase().replace(/_/g, '-');
}

/**
 * @param {string} text
 * @returns {number}
 */
function letterCount(text) {
  return (text.match(LETTER_RE) || []).length;
}

/**
 * @param {string} text
 * @returns {Array<{ text: string, start: number, end: number }>}
 */
export function splitWords(text) {
  let words = [];
  let pattern = /\S+/gu;
  let match;
  while ((match = pattern.exec(String(text || '')))) {
    words.push({
      text: match[0],
      start: match.index,
      end: match.index + match[0].length,
    });
  }
  return words;
}

/**
 * @param {Array<{ text: string }>} words
 * @returns {Array<{ firstWord: number, lastWord: number }>}
 */
function splitSentences(words) {
  let sentences = [];
  let first = 0;
  words.forEach((word, index) => {
    if (SENTENCE_END_RE.test(word.text) || index === words.length - 1) {
      sentences.push({ firstWord: first, lastWord: index });
      first = index + 1;
    }
  });
  return sentences;
}

/**
 * @param {string} text
 * @param {number} [rate]
 * @param {(word: string) => number} [measure] how long a word is when spoken, in letters; by default its letters and digits
 * @returns {{ words: Array<{ text: string, start: number, end: number, startMs: number, endMs: number }>, sentences: Array<{ firstWord: number, lastWord: number, startMs: number, endMs: number }>, totalMs: number }}
 */
export function buildWordTimeline(text, rate = 1, measure = letterCount) {
  let speed = Math.max(0.6, Math.min(2, Number(rate) || 1));
  let scale = 1 / speed;
  let base = splitWords(text);
  let clock = 0;
  let words = base.map((word) => {
    let duration = (WORD_BASE_MS + WORD_LETTER_MS * measure(word.text)) * scale;
    let startMs = Math.round(clock);
    let endMs = Math.round(clock + duration);
    clock = endMs;
    if (SENTENCE_END_RE.test(word.text)) clock += SENTENCE_PAUSE_MS * scale;
    else if (COMMA_END_RE.test(word.text)) clock += COMMA_PAUSE_MS * scale;
    return { ...word, startMs, endMs };
  });

  let sentences = splitSentences(words).map((range) => ({
    ...range,
    startMs: words[range.firstWord].startMs,
    endMs: words[range.lastWord].endMs,
  }));

  let totalMs = words.length ? words[words.length - 1].endMs : 0;
  return { words, sentences, totalMs: Math.max(350, totalMs) };
}

/**
 * @param {{ initial?: number, weight?: number, min?: number, max?: number }} [options]
 * @returns {{ readonly scale: number, observe: (estimatedMs: number, measuredMs: number) => number, reset: (nextScale?: number) => void }}
 */
function createPaceTracker({ initial = 1, weight = 0.4, min = 0.4, max = 2.5 } = {}) {
  let scale = initial;
  return {
    get scale() {
      return scale;
    },
    observe(estimatedMs, measuredMs) {
      if (!(estimatedMs > 180) || !(measuredMs > 180)) return scale;
      let ratio = Math.min(max, Math.max(min, measuredMs / estimatedMs));
      scale += (ratio - scale) * weight;
      return scale;
    },
    reset(nextScale = initial) {
      scale = nextScale;
    },
  };
}

/**
 * @param {SpeechSynthesisVoice} voice
 * @param {string} targetLang
 * @returns {number}
 */
function scoreVoice(voice, targetLang) {
  let vLang = normalizeLang(voice?.lang);
  let target = normalizeLang(targetLang);
  let base = target.split('-')[0];
  let vBase = vLang.split('-')[0];
  let name = String(voice?.name || '').toLowerCase();

  let langMatch = vLang === target ? 100 : vBase === base ? 70 : 0;
  if (!langMatch && base === 'ru' && /русск|russian|milena|yuri|katya/.test(name)) {
    langMatch = 60;
  }
  if (!langMatch) return -1;

  let score = langMatch;
  let preferredList = PREFERRED_VOICE_MAP[base] || [];
  let preferredIdx = preferredList.findIndex((token) => name.includes(token));
  if (preferredIdx >= 0) score += 80 - preferredIdx * 5;
  if (/google/.test(name)) score += 45;
  if (/enhanced|premium|natural|neural|online/.test(name)) score += 25;
  if (/compact/.test(name)) score -= 20;
  return score;
}

/**
 * @param {Array<SpeechSynthesisVoice>} voices
 * @param {string} targetLang
 * @returns {Array<SpeechSynthesisVoice>}
 */
export function rankSpeechVoices(voices, targetLang = 'ru-RU') {
  let list = Array.isArray(voices) ? voices : [];
  return list
    .map((voice) => ({ voice, score: scoreVoice(voice, targetLang) }))
    .filter((entry) => entry.score >= 0)
    .sort((a, b) => b.score - a.score)
    .map((entry) => entry.voice);
}

/**
 * @param {Array<SpeechSynthesisVoice>} voices
 * @param {string} targetLang
 * @param {string} [preferredName]
 * @returns {SpeechSynthesisVoice | null}
 */
export function selectSpeechVoice(voices, targetLang = 'ru-RU', preferredName = '') {
  let list = Array.isArray(voices) ? voices : [];
  if (preferredName) {
    let explicit = list.find((voice) => voice.name === preferredName);
    if (explicit) return explicit;
  }
  let ranked = rankSpeechVoices(list, targetLang);
  return ranked[0] || null;
}

/**
 * @param {SpeechSynthesis | undefined} synth
 * @returns {Promise<Array<SpeechSynthesisVoice>>}
 */
function waitForVoices(synth) {
  if (!synth || typeof synth.getVoices !== 'function') return Promise.resolve([]);
  let existing = synth.getVoices();
  if (existing && existing.length > 0) return Promise.resolve(existing);

  return new Promise((resolve) => {
    let settled = false;
    let finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      synth.removeEventListener?.('voiceschanged', onVoices);
      resolve(synth.getVoices() || []);
    };
    let onVoices = () => {
      if ((synth.getVoices() || []).length > 0) finish();
    };
    let timer = setTimeout(finish, VOICE_WAIT_MS);
    synth.addEventListener?.('voiceschanged', onVoices);
  });
}

/**
 * @param {{
 *   captionEl?: HTMLElement | null,
 *   lang?: string,
 *   synth?: SpeechSynthesis,
 *   UtteranceCtor?: typeof SpeechSynthesisUtterance,
 *   prepareText?: (text: string, context: { lang: string }) => string | { text: string, sourceIndex: (spokenIndex: number) => number },
 *   now?: () => number,
 *   onVoicesChange?: (info: { voices: Array<Record<string, any>>, active: Record<string, any> | null, isFallbackLocalVoice: boolean }) => void,
 *   onSpeakingChange?: (speaking: boolean) => void,
 * }} [options]
 */
export function createSpeechEngine({
  captionEl = null,
  lang = 'ru-RU',
  synth = globalThis.speechSynthesis,
  UtteranceCtor = globalThis.SpeechSynthesisUtterance,
  prepareText = (text) => prepareSpeech(text),
  now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now()),
  onVoicesChange = null,
  onSpeakingChange = null,
} = {}) {
  let muted = false;
  let rate = 1.0;
  let pitch = 1.0;
  let activeLang = lang;
  let activeRun = null;
  let speakSeq = 0;
  let preferredVoiceName = '';
  let lastSpeaking = false;
  let paceByLocale = new Map();

  let getPaceTracker = (loc) => {
    let key = normalizeLang(loc).split('-')[0] || 'ru';
    if (!paceByLocale.has(key)) paceByLocale.set(key, createPaceTracker());
    return paceByLocale.get(key);
  };

  let notifySpeaking = (value) => {
    let next = Boolean(value);
    if (next === lastSpeaking) return;
    lastSpeaking = next;
    if (typeof onSpeakingChange === 'function') onSpeakingChange(next);
  };

  let getFreshVoices = () => {
    if (!synth || typeof synth.getVoices !== 'function') return [];
    return synth.getVoices() || [];
  };

  let describeVoice = (voice) => (
    voice
      ? {
          name: voice.name,
          lang: voice.lang,
          localService: Boolean(voice.localService),
          voiceURI: voice.voiceURI || '',
        }
      : null
  );

  let isFallbackLocalVoice = (voice) => {
    if (!voice) return true;
    let name = String(voice.name || '').toLowerCase();
    return Boolean(voice.localService && !/google|enhanced|premium|natural|neural/.test(name));
  };

  let listMatchingVoices = () => rankSpeechVoices(getFreshVoices(), activeLang).map(describeVoice);
  let getActiveVoice = () => selectSpeechVoice(getFreshVoices(), activeLang, preferredVoiceName);

  let notifyVoices = () => {
    if (typeof onVoicesChange === 'function') {
      let active = getActiveVoice();
      onVoicesChange({
        voices: listMatchingVoices(),
        active: describeVoice(active),
        isFallbackLocalVoice: isFallbackLocalVoice(active),
      });
    }
  };

  if (synth) {
    getFreshVoices();
    synth.addEventListener?.('voiceschanged', notifyVoices);
    setTimeout(notifyVoices, 250);
  }

  // Between two word events the position is only an estimate, and a new event moves it to the word's start. The estimate
  // follows that target smoothly (a time constant of ~90 ms) and never goes back inside a sentence, so the mouth and
  // the caption do not jump or step back at every event.
  const SMOOTH_TAU_MS = 90;
  // `timeMs` is the clock the estimate runs on (wall time minus paused time), so a pause freezes the smoothing too.
  let smoothEstimate = (run, target, timeMs) => {
    let t = timeMs;
    if (run.smoothSentence !== run.sentenceIndex || run.smoothAt === undefined) {
      run.smoothSentence = run.sentenceIndex;
      run.smoothValue = target;
      run.smoothAt = t;
      return target;
    }
    let dt = Math.max(0, t - run.smoothAt);
    run.smoothAt = t;
    let k = 1 - Math.exp(-dt / SMOOTH_TAU_MS);
    let next = run.smoothValue + (target - run.smoothValue) * k;
    run.smoothValue = Math.max(run.smoothValue, next);
    return run.smoothValue;
  };

  let computeRawPositionMs = (run) => {
    if (!run || run.cancelled) return 0;
    if (run.audio && run.aligned) {
      // Real word times and the media clock: nothing is estimated.
      return Math.min(run.totalMs, Math.max(0, run.audio.currentTime * 1000));
    }
    if (run.audio) {
      // Scaled over the recording's length once it is known (an opus stream may not tell it until its end); until then
      // the estimated word times are taken as real milliseconds.
      let duration = run.audio.duration;
      return Number.isFinite(duration) && duration > 0
        ? Math.min(run.totalMs, (run.audio.currentTime / duration) * run.totalMs)
        : Math.min(run.totalMs, run.audio.currentTime * 1000);
    }
    if (run.mutedPlayback) {
      let until = run.paused ? run.pausedAt : now();
      return Math.min(run.totalMs, Math.max(0, until - run.startedAt - run.heldMs));
    }
    let span = run.sentences[Math.min(run.sentenceIndex, Math.max(0, run.sentences.length - 1))];
    if (!span) return 0;
    if (!run.sentenceActive) return span.startMs;

    let until = run.paused ? run.pausedAt : now();
    if (run.anchor && run.anchor.sentence === run.sentenceIndex) {
      let elapsed = Math.max(0, until - run.anchor.at - (run.heldMs - run.anchor.held));
      let nextWord = run.words[run.anchor.word + 1];
      let cap = nextWord && run.anchor.word + 1 <= span.lastWord
        ? nextWord.startMs + 60
        : span.endMs + 120;
      return smoothEstimate(run, Math.min(cap, run.anchor.est + elapsed / run.pace.scale), until - run.heldMs);
    }

    let elapsed = Math.max(0, until - run.sentenceStartedAt - run.heldMs);
    return smoothEstimate(run, Math.min(span.endMs + 120, span.startMs + elapsed / run.pace.scale), until - run.heldMs);
  };

  // The picture is shifted against the sound by one number (ms): positive = it comes later than the sound (the sound is
  // heard first), negative = earlier. The mouth, the caption and everything that reads the clock follow it.
  let syncOffsetMs = 0;
  let computePositionMs = (run) => Math.max(0, computeRawPositionMs(run) - syncOffsetMs);
  // With a positive offset the picture does not start before the sound: it waits until its own time has come.
  let pictureStarted = (run) => syncOffsetMs <= 0 || computeRawPositionMs(run) >= syncOffsetMs;

  let renderCaption = (run, activeIndex) => {
    if (!captionEl || !run) return;
    let doc = captionEl.ownerDocument || globalThis.document;
    if (!run.spans || run.spans.length !== run.words.length) {
      captionEl.textContent = '';
      run.spans = run.words.map((item) => {
        let span = doc.createElement('span');
        span.className = 'chat-show-caption-word';
        span.textContent = item.text;
        captionEl.appendChild(span);
        captionEl.appendChild(doc.createTextNode(' '));
        return span;
      });
    }
    run.spans.forEach((span, idx) => {
      if (idx === activeIndex) span.setAttribute('active', '');
      else span.removeAttribute('active');
    });
  };

  let clearUtteranceHandlers = (utterance) => {
    if (!utterance) return;
    utterance.onstart = null;
    utterance.onresume = null;
    utterance.onboundary = null;
    utterance.onend = null;
    utterance.onerror = null;
  };

  let cancelMedia = () => {
    try {
      if (synth) {
        synth.cancel();
        if (synth.paused) synth.resume();
      }
    } catch {
      /* browser speechSynthesis may be unavailable */
    }
    if (activeRun?.audio) {
      try {
        activeRun.audio.pause();
        activeRun.audio.currentTime = 0;
      } catch {
        /* ignore audio teardown error */
      }
    }
  };

  let stop = () => {
    speakSeq += 1;
    if (activeRun) {
      activeRun.cancelled = true;
      // A stopped voice leaves no word lit.
      renderCaption(activeRun, -1);
      clearUtteranceHandlers(activeRun.utterance);
      if (activeRun.audio) {
        activeRun.audio.onended = null;
        activeRun.audio.onerror = null;
        activeRun.audio.onplaying = null;
      }
      if (activeRun.rafId && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(activeRun.rafId);
      }
      if (activeRun.watchdogTimer) clearTimeout(activeRun.watchdogTimer);
      let resolve = activeRun.resolve;
      cancelMedia();
      activeRun = null;
      resolve({ status: 'cancelled' });
    } else {
      cancelMedia();
    }
    notifySpeaking(false);
  };

  let setPaused = (paused) => {
    if (!activeRun) return;
    if (paused && !activeRun.paused) {
      activeRun.paused = true;
      activeRun.pausedAt = now();
      activeRun.physicallySpeaking = false;
      try {
        activeRun.audio?.pause?.();
        synth?.pause?.();
      } catch {
        /* optional */
      }
      notifySpeaking(false);
    } else if (!paused && activeRun.paused) {
      if (activeRun.pausedAt !== null) {
        activeRun.heldMs += Math.max(0, now() - activeRun.pausedAt);
      }
      activeRun.pausedAt = null;
      activeRun.paused = false;
      if (activeRun.sentenceActive || activeRun.mutedPlayback || activeRun.audio) {
        activeRun.physicallySpeaking = true;
      }
      try {
        activeRun.audio?.play?.().catch(() => {});
        synth?.resume?.();
      } catch {
        /* optional */
      }
      notifySpeaking(!muted);
    }
  };

  let getClock = () => {
    if (!activeRun || activeRun.cancelled) return null;
    let positionMs = computePositionMs(activeRun);
    return {
      playing: Boolean(!activeRun.paused && !activeRun.ended && activeRun.physicallySpeaking && pictureStarted(activeRun)),
      positionMs: Math.max(0, positionMs),
      words: activeRun.words,
    };
  };

  /**
   * @param {string} text
   * @param {{ audioUrl?: string, lang?: string, wordTimes?: Array<{ startMs: number, endMs: number }> }} [options]
   *   `wordTimes`: the real start and end of each word of `text` in the recording `audioUrl`, in order; with them the
   *   caption, the mouth and the cues follow the recording's own clock. A list that does not have one entry for every
   *   word of the text is ignored (the position is then scaled over the recording's length).
   * @returns {Promise<{ status: string }>}
   */
  let speak = async (text, { audioUrl = '', lang: stepLang = '', wordTimes = null } = {}) => {
    stop();
    let mySeq = speakSeq;
    let trimmed = String(text || '').trim();
    if (!trimmed) return { status: 'completed' };
    let speakLang = stepLang || activeLang;

    if (!muted && synth && getFreshVoices().length === 0) {
      await waitForVoices(synth);
      if (mySeq !== speakSeq) return { status: 'cancelled' };
      notifyVoices();
    }

    // A word is as long as it is spoken: a number is read as number words and a formula as the names of its signs.
    let spokenLetters = (word) => {
      let prepared = prepareText(word, { lang: speakLang });
      let spokenText = typeof prepared === 'string' ? prepared : prepared?.text ?? word;
      let digits = (spokenText.match(/\d+/g) || []).reduce((sum, run) => sum + run.length * SPOKEN_LETTERS_PER_DIGIT, 0);
      return (spokenText.match(/\p{L}/gu) || []).length + digits;
    };
    let timeline = buildWordTimeline(trimmed, rate, spokenLetters);
    if (!timeline.words.length) return { status: 'completed' };
    let aligned = false;
    let estimated = null;
    if (audioUrl && Array.isArray(wordTimes) && wordTimes.length === timeline.words.length
      && wordTimes.every((item) => Number.isFinite(item?.startMs) && Number.isFinite(item?.endMs))) {
      estimated = { words: timeline.words.map((word) => ({ ...word })), totalMs: timeline.totalMs };
      timeline.words.forEach((word, index) => {
        word.startMs = Math.round(wordTimes[index].startMs);
        word.endMs = Math.round(wordTimes[index].endMs);
      });
      timeline = { ...timeline, totalMs: Math.max(timeline.totalMs, timeline.words.at(-1).endMs) };
      aligned = true;
    }

    return new Promise((resolve) => {
      let pace = getPaceTracker(speakLang);
      let run = {
        text: trimmed,
        words: timeline.words,
        sentences: timeline.sentences,
        totalMs: timeline.totalMs,
        aligned,
        pace,
        sentenceIndex: 0,
        startedAt: now(),
        sentenceStartedAt: 0,
        pausedAt: null,
        heldMs: 0,
        paused: false,
        ended: false,
        cancelled: false,
        sentenceActive: false,
        physicallySpeaking: false,
        mutedPlayback: false,
        sawBoundary: false,
        anchor: null,
        paceMark: null,
        rafId: 0,
        watchdogTimer: 0,
        spans: null,
        utterance: null,
        audio: null,
        resolve,
      };
      activeRun = run;

      let finish = () => {
        if (run.cancelled || run.ended) return;
        run.ended = true;
        run.physicallySpeaking = false;
        run.sentenceActive = false;
        renderCaption(run, -1);
        if (run.rafId && typeof cancelAnimationFrame === 'function') {
          cancelAnimationFrame(run.rafId);
        }
        if (run.watchdogTimer) clearTimeout(run.watchdogTimer);
        clearUtteranceHandlers(run.utterance);
        if (activeRun === run) activeRun = null;
        notifySpeaking(false);
        resolve({ status: 'completed' });
      };

      let onSentenceBoundary = (localWords, charIndex) => {
        let span = run.sentences[run.sentenceIndex];
        if (!span) return;
        let k = localWords.findIndex((word) => charIndex < word.end);
        if (k < 0) k = localWords.length - 1;
        let wordIdx = span.firstWord + k;
        if (wordIdx > span.lastWord) return;
        let at = now();
        let est = run.words[wordIdx].startMs;
        run.sawBoundary = true;
        if (run.paceMark && est - run.paceMark.est >= 600) {
          run.pace.observe(
            est - run.paceMark.est,
            at - run.paceMark.at - (run.heldMs - run.paceMark.held),
          );
          run.paceMark = null;
        }
        if (!run.paceMark) run.paceMark = { est, at, held: run.heldMs };
        run.anchor = { sentence: run.sentenceIndex, word: wordIdx, est, at, held: run.heldMs };
      };

      let startSentence = () => {
        if (run.cancelled || run.ended) return;
        if (run.sentenceIndex >= run.sentences.length) {
          finish();
          return;
        }

        let hasTts = Boolean(!muted && synth && typeof UtteranceCtor === 'function');
        if (!hasTts) {
          run.mutedPlayback = true;
          run.physicallySpeaking = true;
          run.sentenceActive = true;
          return;
        }

        let span = run.sentences[run.sentenceIndex];
        let sliceText = run.text.slice(
          run.words[span.firstWord].start,
          run.words[span.lastWord].end,
        );
        let localWords = splitWords(sliceText);
        // The voice reads prepared text (formulas and signs as words); the caption and the highlight keep the source.
        let prepared = prepareText(sliceText, { lang: speakLang });
        let spoken = typeof prepared === 'string' ? { text: prepared, sourceIndex: (index) => index } : prepared;
        let utterance = new UtteranceCtor(spoken.text);
        utterance.lang = speakLang;
        let voice = selectSpeechVoice(getFreshVoices(), speakLang, preferredVoiceName);
        if (voice) utterance.voice = voice;
        utterance.rate = rate;
        utterance.pitch = pitch;

        let isCurrent = () => activeRun === run && !run.cancelled && run.utterance === utterance;
        let armWatchdog = () => {
          if (run.watchdogTimer) clearTimeout(run.watchdogTimer);
          let estLen = Math.max(800, (span.endMs - span.startMs) * run.pace.scale);
          run.watchdogTimer = setTimeout(() => {
            if (!isCurrent()) return;
            run.sentenceActive = false;
            run.physicallySpeaking = false;
            run.sentenceIndex += 1;
            startSentence();
          }, estLen + 3500);
        };

        utterance.onstart = () => {
          if (!isCurrent()) return;
          if (run.sentenceActive) {
            if (run.pausedAt !== null) run.heldMs += Math.max(0, now() - run.pausedAt);
            run.pausedAt = null;
            run.paused = false;
            run.physicallySpeaking = true;
            return;
          }
          run.sentenceStartedAt = now();
          run.heldMs = 0;
          run.pausedAt = null;
          run.anchor = null;
          run.paceMark = null;
          run.sentenceActive = true;
          run.paused = false;
          run.physicallySpeaking = true;
          notifySpeaking(true);
          armWatchdog();
        };

        utterance.onresume = () => {
          if (!isCurrent()) return;
          if (run.pausedAt !== null) run.heldMs += Math.max(0, now() - run.pausedAt);
          run.pausedAt = null;
          run.paused = false;
          run.physicallySpeaking = true;
        };

        utterance.onboundary = (event) => {
          if (!isCurrent()) return;
          if (event?.name && event.name !== 'word') return;
          onSentenceBoundary(localWords, spoken.sourceIndex(Number(event?.charIndex) || 0));
        };

        utterance.onend = () => {
          if (!isCurrent()) return;
          if (run.watchdogTimer) clearTimeout(run.watchdogTimer);
          if (run.sentenceActive) {
            let pausedDur = run.pausedAt === null ? 0 : Math.max(0, now() - run.pausedAt);
            run.pace.observe(
              span.endMs - span.startMs,
              now() - run.sentenceStartedAt - run.heldMs - pausedDur,
            );
          }
          run.sentenceActive = false;
          run.physicallySpeaking = false;
          clearUtteranceHandlers(utterance);
          run.sentenceIndex += 1;
          startSentence();
        };

        utterance.onerror = () => {
          if (!isCurrent()) return;
          if (run.watchdogTimer) clearTimeout(run.watchdogTimer);
          run.sentenceActive = false;
          run.physicallySpeaking = false;
          clearUtteranceHandlers(utterance);
          run.sentenceIndex += 1;
          startSentence();
        };

        run.utterance = utterance;
        try {
          synth.speak(utterance);
          armWatchdog();
        } catch {
          run.mutedPlayback = true;
          run.physicallySpeaking = true;
          run.sentenceActive = true;
        }
      };

      let tick = () => {
        if (run.cancelled || run.ended) return;
        let posMs = computePositionMs(run);
        if (run.physicallySpeaking && !run.paused && !pictureStarted(run)) {
          renderCaption(run, -1);
        } else if (run.physicallySpeaking && !run.paused) {
          let activeIdx = 0;
          for (let i = 0; i < run.words.length; i++) {
            if (run.words[i].startMs <= posMs) activeIdx = i;
            else break;
          }
          renderCaption(run, activeIdx);
        }
        if (run.mutedPlayback && posMs >= run.totalMs) {
          finish();
          return;
        }
        if (typeof globalThis.requestAnimationFrame === 'function') {
          run.rafId = globalThis.requestAnimationFrame(tick);
        }
      };

      renderCaption(run, -1);

      if (!muted && audioUrl && typeof globalThis.Audio === 'function') {
        try {
          let audio = new globalThis.Audio(audioUrl);
          run.audio = audio;
          run.sentenceActive = true;
          if (run.aligned) {
            // The recording needs time to load and start: the mouth and the caption wait for the sound.
            audio.onplaying = () => {
              if (run.cancelled || run.ended || run.audio !== audio) return;
              run.physicallySpeaking = true;
              notifySpeaking(true);
            };
          } else {
            run.physicallySpeaking = true;
            notifySpeaking(true);
          }
          audio.onended = () => finish();
          let fallBackToVoice = () => {
            run.audio = null;
            if (run.aligned && estimated) {
              run.words.forEach((word, index) => { word.startMs = estimated.words[index].startMs; word.endMs = estimated.words[index].endMs; });
              run.totalMs = estimated.totalMs;
              run.aligned = false;
            }
          };
          audio.onerror = () => {
            fallBackToVoice();
            run.physicallySpeaking = false;
            run.sentenceActive = false;
            startSentence();
          };
          audio.play().catch(() => {
            fallBackToVoice();
            run.physicallySpeaking = false;
            run.sentenceActive = false;
            startSentence();
          });
        } catch {
          startSentence();
        }
      } else {
        startSentence();
      }

      if (typeof globalThis.requestAnimationFrame === 'function') {
        run.rafId = globalThis.requestAnimationFrame(tick);
      } else if (run.mutedPlayback) {
        finish();
      }
    });
  };

  return {
    speak,
    stop,
    setPaused,
    getClock,
    /** Shifts the picture against the sound, in ms: positive = later than the sound, negative = earlier. */
    setSyncOffset(ms) {
      syncOffsetMs = Number.isFinite(Number(ms)) ? Math.max(-1500, Math.min(1500, Number(ms))) : 0;
    },
    getSyncOffset: () => syncOffsetMs,
    getVoiceInfo: () => describeVoice(getActiveVoice()),
    isFallbackLocalVoice: () => isFallbackLocalVoice(getActiveVoice()),
    listVoices: listMatchingVoices,
    setVoiceName: (name) => {
      preferredVoiceName = String(name || '');
      paceByLocale.clear();
      notifyVoices();
    },
    setLang: (nextLang) => {
      activeLang = String(nextLang || 'ru-RU');
      notifyVoices();
    },
    setMuted: (value) => {
      muted = Boolean(value);
      if (muted && activeRun) {
        cancelMedia();
        activeRun.mutedPlayback = true;
        activeRun.physicallySpeaking = true;
      }
    },
    isMuted: () => muted,
    setRate: (value) => {
      rate = Math.max(0.7, Math.min(1.6, Number(value) || 1));
    },
    /** The pitch of the browser voice, 0.5 (low) to 2 (high), 1 by default; it does not change how long a word lasts. */
    setPitch: (value) => {
      pitch = Math.max(0.5, Math.min(2, Number(value) || 1));
    },
  };
}

export default createSpeechEngine;
