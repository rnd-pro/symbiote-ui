import assert from 'node:assert/strict';
import { test } from 'node:test';

import { parseShowMdV1 } from '../chat/show-md-v1.js';

const HEADER = ['---', 'id: demo', 'lang: ru-RU', 'showmd: v1', '---', '', '# Demo', ''];

function scene(lines) {
  return [...HEADER, '## [demo | mode=read] Demo', '@audio ./clips/demo.opus', '@align ./aligned/demo.json', ...lines]
    .join('\n');
}

test('v1 parser reads spoken words, point cues and range cues with their word anchors', () => {
  const result = parseShowMdV1(scene([
    'Первое слово <!-- @show profile.experience policy:required -->коммерческая линия'
      + ' <!-- @select article.demo.block as:underline -->и ещё фраза<!-- /select --> конца.',
  ]));
  assert.deepEqual(result.errors, []);
  assert.equal(result.scene.id, 'demo');
  assert.equal(result.scene.mode, 'read');
  assert.equal(result.scene.audio.path, './clips/demo.opus');
  assert.equal(result.scene.align.path, './aligned/demo.json');
  assert.deepEqual(result.scene.words.map((word) => word.text), [
    'Первое', 'слово', 'коммерческая', 'линия', 'и', 'ещё', 'фраза', 'конца.',
  ]);
  const [show, select] = result.scene.anchors;
  assert.equal(show.intent, 'show');
  assert.equal(show.target, 'profile.experience');
  assert.equal(show.policy, 'required');
  assert.equal(show.wordIndex, 2);
  assert.equal(select.intent, 'select');
  assert.equal(select.argument, 'as:underline');
  assert.equal(select.wordIndex, 4);
  assert.equal(select.endWordIndex, 7);
});

test('v1 parser keeps comments out of the spoken words', () => {
  const result = parseShowMdV1(scene(['Одно <!-- @mark a.b --> два.']));
  assert.deepEqual(result.scene.words.map((word) => word.text), ['Одно', 'два.']);
});

test('v1 parser requires showmd: v1 in the frontmatter', () => {
  const legacy = scene(['Текст.']).replace('showmd: v1', 'lang: ru-RU');
  const result = parseShowMdV1(legacy);
  assert.equal(result.scene, null);
  assert.match(result.errors[0].message, /must declare showmd: v1/u);
});

test('v1 parser rejects a select that is not closed, nested, or orphaned, with line numbers', () => {
  const unclosed = parseShowMdV1(scene(['<!-- @select a.b -->слово']));
  assert.ok(unclosed.errors.some((error) => /not closed by \/select/u.test(error.message)));

  const nested = parseShowMdV1(scene(['<!-- @select a.b -->один <!-- @select c.d -->два<!-- /select --><!-- /select -->']));
  assert.ok(nested.errors.some((error) => /nested @select/u.test(error.message)));

  const orphan = parseShowMdV1(scene(['слово<!-- /select -->']));
  assert.ok(orphan.errors.some((error) => /orphan \/select/u.test(error.message)));
  assert.equal(orphan.errors[0].line, 12);
});

test('v1 parser checks argument grammar: go and show take none, mark takes only as:underline', () => {
  const goArg = parseShowMdV1(scene(['Слово <!-- @go projects/x extra -->дальше.']));
  assert.ok(goArg.errors.some((error) => /@go takes no argument/u.test(error.message)));

  const markArg = parseShowMdV1(scene(['Слово <!-- @mark a.b bold -->дальше.']));
  assert.ok(markArg.errors.some((error) => /argument must be as:underline/u.test(error.message)));

  const doNone = parseShowMdV1(scene(['Слово <!-- @do chat.actions.x -->дальше.']));
  assert.ok(doNone.errors.some((error) => /@do needs an action/u.test(error.message)));
});

test('v1 parser rejects a cue with no spoken word after it', () => {
  const result = parseShowMdV1(scene(['Конец фразы. <!-- @show a.b -->']));
  assert.ok(result.errors.some((error) => /@show has no spoken word after it/u.test(error.message)));
});

test('v1 parser rejects a second scene in one file', () => {
  const twice = `${scene(['Один.'])}\n## [other | mode=read] Other\nДва.\n`;
  const result = parseShowMdV1(twice);
  assert.ok(result.errors.some((error) => /exactly one scene/u.test(error.message)));
});

test('v1 parser rejects a malformed comment and an unknown policy', () => {
  const badComment = parseShowMdV1(scene(['Слово <!-- @show a.b --> <!-- без закрытия']));
  assert.ok(badComment.errors.length > 0);

  const badPolicy = parseShowMdV1(scene(['Слово <!-- @show a.b policy:sometimes -->дальше.']));
  assert.ok(badPolicy.errors.some((error) => /unknown policy "sometimes"/u.test(error.message)));
});

test('v1 parser returns key:value refinements as options and keeps as: and policy: apart', () => {
  const result = parseShowMdV1(scene([
    'Слово <!-- @do media/x/ims/gallery click frames:1,2,3 safe:five-frame policy:optional -->дальше'
      + ' <!-- @mark a.b as:underline series:s1 -->ещё.',
  ]));
  assert.deepEqual(result.errors, []);
  const [click, mark] = result.scene.anchors;
  assert.equal(click.argument, 'click');
  assert.equal(click.policy, 'optional');
  assert.deepEqual(click.options, { frames: '1,2,3', safe: 'five-frame' });
  assert.equal(mark.argument, 'as:underline');
  assert.deepEqual(mark.options, { series: 's1' });

  const asOther = parseShowMdV1(scene(['Слово <!-- @mark a.b as:bold -->дальше.']));
  assert.ok(asOther.errors.some((error) => /argument must be as:underline/u.test(error.message)));
  const quoted = parseShowMdV1(scene(['Слово <!-- @select a.b text:"две фразы" -->дальше<!-- /select -->.']));
  assert.deepEqual(quoted.errors, []);
  assert.deepEqual(quoted.scene.anchors[0].options, { text: 'две фразы' });
  const unclosed = parseShowMdV1(scene(['Слово <!-- @mark a.b text:"без -->дальше.']));
  assert.ok(unclosed.errors.length > 0);
  const repeated = parseShowMdV1(scene(['Слово <!-- @mark a.b series:a series:b -->дальше.']));
  assert.ok(repeated.errors.some((error) => /repeats series:/u.test(error.message)));
});
