import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSpeechEngine } from '../chat/show-speech-engine.js';
import { speakableText } from '../chat/show-speech-text.js';

class FakeAudio {
  constructor(url) { this.url = url; this.currentTime = 0; this.duration = NaN; this.paused = true; FakeAudio.last = this; }
  play() { this.paused = false; return Promise.resolve(); }
  pause() { this.paused = true; }
}

const words = [{ startMs: 0, endMs: 400 }, { startMs: 700, endMs: 1300 }, { startMs: 1900, endMs: 2500 }];

async function withAudio(run) {
  let previous = globalThis.Audio;
  globalThis.Audio = FakeAudio;
  try {
    let engine = createSpeechEngine({ captionEl: null, lang: 'ru-RU', synth: null });
    let promise = engine.speak('Раз два три', { audioUrl: 'clip.opus', wordTimes: words });
    await run(engine, FakeAudio.last);
    engine.stop();
    await promise;
  } finally {
    globalThis.Audio = previous;
  }
}

test('with word times the clock is the recording: real word times and the media position', async () => {
  await withAudio(async (engine, audio) => {
    audio.onplaying();
    audio.currentTime = 1.5;
    let clock = engine.getClock();
    assert.equal(clock.positionMs, 1500);
    assert.deepEqual(clock.words.map((w) => [w.startMs, w.endMs]), words.map((w) => [w.startMs, w.endMs]));
    assert.equal(clock.playing, true);
  });
});

test('the mouth and the caption wait for the sound: not playing until the recording starts', async () => {
  await withAudio(async (engine) => {
    assert.equal(engine.getClock().playing, false);
  });
});

test('a list of times that does not fit the text is ignored', async () => {
  let previous = globalThis.Audio;
  globalThis.Audio = FakeAudio;
  try {
    let engine = createSpeechEngine({ captionEl: null, lang: 'ru-RU', synth: null });
    let promise = engine.speak('Раз два три', { audioUrl: 'clip.opus', wordTimes: words.slice(0, 2) });
    let clock = engine.getClock();
    assert.notEqual(clock.words[1].startMs, 700);
    engine.stop();
    await promise;
  } finally {
    globalThis.Audio = previous;
  }
});

test('stopping pauses the recording and leaves no speech', async () => {
  let audio;
  await withAudio(async (engine, current) => { audio = current; audio.onplaying(); });
  assert.equal(audio.paused, true);
});

test('the division sign is read as words, not dropped', () => {
  assert.equal(speakableText('Ток равен U ÷ R'), 'Ток равен U делить на R');
});

test('a number is timed as it is spoken, not as the digits it is written with', async () => {
  class Utterance { constructor(text) { this.text = text; } }
  let synth = {
    getVoices: () => [{ name: 'V', lang: 'ru-RU', localService: true, voiceURI: 'v' }],
    addEventListener() {}, removeEventListener() {}, cancel() {}, pause() {}, resume() {},
    speak() {}, paused: false,
  };
  let engine = createSpeechEngine({ captionEl: null, lang: 'ru-RU', synth, UtteranceCtor: Utterance, now: () => 0 });
  let promise = engine.speak('В 2026 году я также', {});
  let [, year, , ] = engine.getClock().words;
  assert.ok(year.endMs - year.startMs > 800, `the year lasts ${year.endMs - year.startMs} ms`);
  engine.stop();
  await promise;
});

test('the pitch of the voice can be raised for a tutor and is given to every utterance', async () => {
  class Utterance { constructor(text) { this.text = text; } }
  let pitches = [];
  let synth = {
    getVoices: () => [{ name: 'V', lang: 'ru-RU', localService: true, voiceURI: 'v' }],
    addEventListener() {}, removeEventListener() {}, cancel() {}, pause() {}, resume() {},
    speak(utterance) { pitches.push(utterance.pitch); utterance.onend?.(); }, paused: false,
  };
  let engine = createSpeechEngine({ captionEl: null, lang: 'ru-RU', synth, UtteranceCtor: Utterance, now: () => 0 });
  await Promise.race([engine.speak('Привет.'), new Promise((resolve) => setTimeout(resolve, 200))]);
  engine.setPitch(1.35);
  await Promise.race([engine.speak('Привет.'), new Promise((resolve) => setTimeout(resolve, 200))]);
  engine.setPitch(9);
  await Promise.race([engine.speak('Привет.'), new Promise((resolve) => setTimeout(resolve, 200))]);
  engine.stop();
  assert.deepEqual(pitches, [1, 1.35, 2]);
});
