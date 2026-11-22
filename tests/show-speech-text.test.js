import assert from 'node:assert/strict';
import { test } from 'node:test';

import { prepareSpeech, speakableText } from '../chat/show-speech-text.js';
import { createSpeechEngine } from '../chat/show-speech-engine.js';

test('formulas and signs are spoken as words in the language of the sentence', () => {
  assert.equal(speakableText('Молекула воды H₂O собрана; I = U / R, 6 / 3'), 'Молекула воды аш два о собрана; I равно U делить на R, 6 делить на 3');
  assert.equal(speakableText('Do you play ___? yes/no'), 'Do you play blank? yes or no');
  assert.equal(speakableText('Углы ∠B и ∠C равны; угол ∠A = 60°'), 'Углы B и угол C равны; угол A равно 60°');
  assert.equal(speakableText('Площадь a² и b³, pH 7 — нейтральная'), 'Площадь a в квадрате и b в кубе, пэ аш 7, нейтральная');
  assert.equal(speakableText('A + B = C & D'), 'A plus B equals C and D');
});

test('backslashes, slashes between words and markup are never spoken by name', () => {
  let spoken = speakableText('путь \\ назад / вперёд {x} [y] <z> ~ ^ | `код` **жирный**');
  assert.doesNotMatch(spoken, /[\\/|`*~^<>{}\[\]]/);
  assert.match(spoken, /назад или вперёд/);
});

test('plain text is left as it is', () => {
  let text = 'Отлично! Ты замкнул цепь, и лампочка загорелась.';
  assert.equal(speakableText(text), text);
});

test('a product dictionary is applied first, on whole words only', () => {
  assert.equal(speakableText('Symbiote и Symbioteer', { dictionary: { Symbiote: 'Симбиот' } }), 'Симбиот и Symbioteer');
});

test('the source index follows the replaced text, so the word highlight stays on the right word', () => {
  let source = 'Вода H₂O готова';
  let { text, sourceIndex } = prepareSpeech(source);
  assert.equal(text, 'Вода аш два о готова');
  // "готова" starts at 15 in the spoken text and at 9 in the source
  assert.equal(sourceIndex(text.indexOf('готова')), source.indexOf('готова'));
  // every spoken character of the replaced formula points at where the formula starts
  assert.equal(sourceIndex(text.indexOf('аш')), source.indexOf('H₂O'));
  assert.equal(sourceIndex(text.indexOf('два')), source.indexOf('H₂O'));
  assert.equal(sourceIndex(10_000), source.length - 1);
});

test('the speech engine gives the voice the prepared text', async () => {
  let spoken = [];
  class Utterance { constructor(text) { this.text = text; } }
  let synth = {
    getVoices: () => [{ name: 'Test voice', lang: 'ru-RU', localService: true, voiceURI: 'test' }],
    addEventListener() {},
    removeEventListener() {},
    cancel() {},
    pause() {},
    resume() {},
    speak(utterance) { spoken.push(utterance.text); utterance.onend?.(); },
    paused: false,
  };
  let engine = createSpeechEngine({ captionEl: null, lang: 'ru-RU', synth, UtteranceCtor: Utterance, now: () => 0 });
  await Promise.race([engine.speak('Вода H₂O готова.'), new Promise((resolve) => setTimeout(resolve, 400))]);
  engine.stop?.();
  assert.deepEqual(spoken, ['Вода аш два о готова.']);
});
