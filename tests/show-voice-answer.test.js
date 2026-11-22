import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  createPhrasePicker, matchAnswer, shuffleOptions, splitOptionLabel, tokenize,
} from '../chat/show-voice-answer.js';

const yesNo = [
  { id: 'yes', label: "Yes, I do ~ yeah ~ yep ~ sure ~ of course" },
  { id: 'no', label: "No, I don't ~ nope ~ not really" },
];
const sports = [
  { id: 'chess', label: 'chess' },
  { id: 'tennis', label: 'tennis' },
  { id: 'football', label: 'football' },
];
const grammar = [
  { id: 'right', label: 'I play chess.' },
  { id: 'ing', label: 'I playing chess.' },
  { id: 's', label: 'I plays chess.' },
];
const pick = (transcript, options) => {
  let result = matchAnswer(transcript, options);
  return result.status === 'match' ? result.option.id : result.status;
};

test('words are what is compared: punctuation, fillers and contractions do not matter', () => {
  assert.deepEqual(tokenize("Um, I'd say... it's CHESS!"), ['um', 'i', 'would', 'say', 'it', 'is', 'chess']);
  assert.deepEqual(tokenize('два ампера'), ['2', 'ампера']);
});

test('a person answers in their own words', () => {
  assert.equal(pick('chess', sports), 'chess');
  assert.equal(pick('I think it is chess', sports), 'chess');
  assert.equal(pick('um well maybe tennis please', sports), 'tennis');
  assert.equal(pick('yeah', yesNo), 'yes');
  assert.equal(pick('yes I do', yesNo), 'yes');
  assert.equal(pick('of course', yesNo), 'yes');
  assert.equal(pick('nope', yesNo), 'no');
  assert.equal(pick("I don't", yesNo), 'no');
});

test('a near word is accepted: the recogniser hears "chest" or "tenis"', () => {
  assert.equal(pick('chest', sports), 'chess');
  assert.equal(pick('tenis', sports), 'tennis');
  assert.equal(pick('footbal', sports), 'football');
});

test('a negated option is not chosen', () => {
  assert.equal(pick('not tennis, chess', sports), 'chess');
  assert.equal(pick('I do not', yesNo), 'no');
  assert.equal(pick('no I do not', yesNo), 'no');
});

test('"no," before a comma answers a thought, it does not negate the next word', () => {
  assert.equal(pick('no, chess', sports), 'chess');
  assert.equal(pick('нет, два ампера', [{ id: '1', label: '1 А ~ один ампер' }, { id: '2', label: '2 А ~ два ампера' }]), '2');
  assert.equal(pick('not chess', sports), 'none');
  assert.equal(pick('not tennis chess', sports), 'chess');
});

test('a whole sentence beats a near one', () => {
  assert.equal(pick('I play chess', grammar), 'right');
  assert.equal(pick('I plays chess', grammar), 's');
  assert.equal(pick('I playing chess', grammar), 'ing');
});

test('two options said together are ambiguous, nothing said is none', () => {
  let both = matchAnswer('chess or tennis', sports);
  assert.equal(both.status, 'ambiguous');
  assert.deepEqual(both.options.map((option) => option.id).sort(), ['chess', 'tennis']);
  assert.equal(matchAnswer('I like swimming', sports).status, 'none');
  assert.equal(matchAnswer('', sports).status, 'none');
  assert.equal(matchAnswer('anything', []).status, 'none');
});

test('alternatives follow the label after ~', () => {
  assert.deepEqual(splitOptionLabel('Yes, I do ~ yeah ~ sure'), { label: 'Yes, I do', aliases: ['yeah', 'sure'] });
  assert.deepEqual(splitOptionLabel('chess'), { label: 'chess', aliases: [] });
});

test('options are shuffled, and never shown in the order of the last time', () => {
  let ids = (list) => list.map((option) => option.id);
  let order = ['chess', 'tennis', 'football'];
  for (let attempt = 0; attempt < 40; attempt += 1) {
    let shuffled = shuffleOptions(sports, { previous: order });
    assert.notDeepEqual(ids(shuffled), order);
    assert.deepEqual(ids(shuffled).sort(), [...order].sort());
  }
  let stubborn = shuffleOptions(sports, { previous: order, random: () => 0.999999 });
  assert.notDeepEqual(ids(stubborn), order);
  assert.deepEqual(ids(shuffleOptions([sports[0]])), ['chess']);
});

test('the phrase picker never repeats a line twice in a row', () => {
  let say = createPhrasePicker({ retry: ['a', 'b', 'c'], single: ['only'] });
  let last = '';
  for (let attempt = 0; attempt < 60; attempt += 1) {
    let line = say('retry');
    assert.notEqual(line, last);
    last = line;
  }
  assert.equal(say('single'), 'only');
  assert.equal(say('single'), 'only');
  assert.equal(say('missing'), '');
});
