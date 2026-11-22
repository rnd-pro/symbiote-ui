const ECHO_COOLDOWN_MS = 350;
const DEDUP_WINDOW_MS = 1200;
const MAX_CONSECUTIVE_ERRORS = 4;
const TERMINAL_ERRORS = Object.freeze([
  'not-allowed',
  'service-not-allowed',
  'audio-capture',
  'not-supported',
]);

/**
 * @param {{
 *   lang?: string,
 *   onInterim?: (text: string) => void,
 *   onFinal?: (text: string, meta: { source: 'speech' | 'text', confidence?: number }) => void,
 *   onStatusChange?: (status: { supported: boolean, enabled: boolean, listening: boolean, speaking: boolean }) => void,
 *   onError?: (err: { code: string, message: string }) => void,
 * }} [options]
 */
export function createVoiceListener({
  lang = 'ru-RU',
  onInterim = null,
  onFinal = null,
  onStatusChange = null,
  onError = null,
} = {}) {
  let RecognitionCtor = typeof globalThis !== 'undefined'
    ? (globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition || null)
    : null;

  let activeLang = lang;
  let enabled = false;
  let speaking = false;
  let listening = false;
  let recognition = null;
  let restartTimer = 0;
  let consecutiveErrors = 0;
  let lastFinal = { text: '', at: 0 };

  let emitStatus = () => {
    if (typeof onStatusChange === 'function') {
      onStatusChange({
        supported: Boolean(RecognitionCtor),
        enabled,
        listening,
        speaking,
      });
    }
  };

  let clearRestartTimer = () => {
    if (restartTimer) {
      clearTimeout(restartTimer);
      restartTimer = 0;
    }
  };

  let teardownRecognition = () => {
    if (!recognition) return;
    let rec = recognition;
    recognition = null;
    rec.onstart = null;
    rec.onresult = null;
    rec.onerror = null;
    rec.onend = null;
    try {
      rec.abort();
    } catch {
      /* ignore teardown abort error */
    }
    listening = false;
  };

  let scheduleStart = (delayMs = 0) => {
    clearRestartTimer();
    if (!enabled || speaking || !RecognitionCtor) return;
    restartTimer = setTimeout(() => {
      restartTimer = 0;
      startSession();
    }, delayMs);
  };

  let handleFinalText = (rawText, meta) => {
    let text = String(rawText || '').trim();
    if (!text) return;
    let now = Date.now();
    if (text === lastFinal.text && now - lastFinal.at < DEDUP_WINDOW_MS) {
      return;
    }
    lastFinal = { text, at: now };
    if (typeof onFinal === 'function') onFinal(text, meta);
  };

  function startSession() {
    if (!enabled || speaking || recognition || !RecognitionCtor) return;

    let rec = new RecognitionCtor();
    rec.lang = activeLang;
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    recognition = rec;

    rec.onstart = () => {
      if (recognition !== rec) return;
      listening = true;
      consecutiveErrors = 0;
      emitStatus();
    };

    rec.onresult = (event) => {
      if (recognition !== rec || speaking) return;
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        let item = event.results[i];
        let transcript = item?.[0]?.transcript || '';
        if (item.isFinal) {
          handleFinalText(transcript, {
            source: 'speech',
            confidence: item?.[0]?.confidence,
          });
        } else {
          interim += transcript;
        }
      }
      if (interim && typeof onInterim === 'function') {
        onInterim(interim.trim());
      }
    };

    rec.onerror = (event) => {
      if (recognition !== rec) return;
      let code = String(event?.error || 'recognition-error');
      if (code === 'aborted' || code === 'no-speech') return;
      consecutiveErrors += 1;
      if (TERMINAL_ERRORS.includes(code) || consecutiveErrors >= MAX_CONSECUTIVE_ERRORS) {
        enabled = false;
        teardownRecognition();
        emitStatus();
        if (typeof onError === 'function') {
          onError({
            code,
            message: code === 'not-allowed' || code === 'service-not-allowed'
              ? 'Нет доступа к микрофону. Можно отвечать текстом ниже.'
              : 'Распознавание речи недоступно. Используйте текстовый ввод ниже.',
          });
        }
      }
    };

    rec.onend = () => {
      if (recognition !== rec) return;
      recognition = null;
      listening = false;
      emitStatus();
      if (enabled && !speaking) {
        scheduleStart(180);
      }
    };

    try {
      rec.start();
    } catch {
      recognition = null;
      listening = false;
      enabled = false;
      emitStatus();
      if (typeof onError === 'function') {
        onError({
          code: 'start-failed',
          message: 'Не удалось запустить микрофон в этом браузере.',
        });
      }
    }
  }

  let start = () => {
    if (!RecognitionCtor) {
      enabled = false;
      emitStatus();
      if (typeof onError === 'function') {
        onError({
          code: 'not-supported',
          message: 'SpeechRecognition не поддерживается в этом окне. Введите команду текстом.',
        });
      }
      return false;
    }
    enabled = true;
    consecutiveErrors = 0;
    emitStatus();
    if (!speaking) startSession();
    return true;
  };

  let stop = () => {
    enabled = false;
    clearRestartTimer();
    teardownRecognition();
    emitStatus();
  };

  let setSpeaking = (nextSpeaking) => {
    let active = Boolean(nextSpeaking);
    if (active === speaking) return;
    speaking = active;
    clearRestartTimer();
    if (speaking) {
      teardownRecognition();
      emitStatus();
    } else {
      emitStatus();
      if (enabled) scheduleStart(ECHO_COOLDOWN_MS);
    }
  };

  return {
    isSupported: () => Boolean(RecognitionCtor),
    isEnabled: () => enabled,
    setLang: (nextLang) => {
      activeLang = String(nextLang || 'ru-RU');
      if (enabled && !speaking) {
        teardownRecognition();
        scheduleStart(80);
      }
    },
    start,
    stop,
    toggle: () => (enabled ? stop() : start()),
    setSpeaking,
    submitText: (rawText) => {
      handleFinalText(rawText, { source: 'text' });
    },
  };
}

export default createVoiceListener;
