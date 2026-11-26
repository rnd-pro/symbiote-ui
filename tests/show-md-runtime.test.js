import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseHTML } from 'linkedom';

import {
  DEFAULT_MASK,
  MASK_ORDER,
} from '../chat/presenter-rig-masks.js';
import {
  createShowMdRuntime,
  createSpeechEngine,
  createStrokeEngine,
  matchVoiceIntent,
  normalizeStrokeAsset,
  parseCourseGraph,
  parseShowMd,
  rankSpeechVoices,
  resolveSemanticTarget,
  validateCourseGraph,
} from '../chat/show-runtime.js';

function makeDom(html = '<!doctype html><html><body></body></html>') {
  let { window } = parseHTML(html);
  Object.defineProperty(window, 'innerWidth', { value: 960 });
  Object.defineProperty(window, 'innerHeight', { value: 720 });
  window.getComputedStyle = () => ({
    overflow: 'visible',
    overflowX: 'visible',
    overflowY: 'visible',
    clipPath: 'none',
    contain: '',
  });
  window.matchMedia = () => ({ matches: true });
  // Frames run on a timer so that animation loops (speech clock, presenter) finish, as they do in a browser.
  window.requestAnimationFrame = (callback) => setTimeout(() => callback(Date.now()), 16);
  window.cancelAnimationFrame = (id) => clearTimeout(id);
  return window;
}

function attachRect(el, rect) {
  el.getBoundingClientRect = () => ({
    ...rect,
    right: rect.left + rect.width,
    bottom: rect.top + rect.height,
  });
  return el;
}

test('DEFAULT_MASK matches CV Show (astro first)', () => {
  assert.equal(DEFAULT_MASK, 'astro');
  assert.deepEqual(MASK_ORDER, ['astro', 'walle', 'bot']);
});

test('E-SHOW-01: parses EDU-001 ShowMD, resolves semantic quotes without data-show-target, and rejects ambiguity', () => {
  let md = `---
id: edu-001-triangle-angles
subject: Геометрия · 7 класс
---
# Сумма углов треугольника

## [intro | mode=read | page=1] Главная теорема
@marker underline quote:"Сумма углов треугольника"
@stroke asset:angle-sum-formula triangle.svg
Сумма углов треугольника равна ста восьмидесяти градусам.

## [quiz | mode=assess | page=2] Проверка
@question Чему равен третий угол при 50° и 70°?
@option 50 | 50° | Почти!
@option *60 | 60° | Точно 60°!
Выбери ответ.
`;

  let parsed = parseShowMd(md);
  assert.equal(parsed.title, 'Сумма углов треугольника');
  assert.equal(parsed.steps.length, 2);
  assert.equal(parsed.steps[0].page, 1);
  assert.equal(parsed.steps[0].cues[1].type, 'stroke');
  assert.equal(parsed.steps[0].cues[1].asset, 'angle-sum-formula');

  let win = makeDom(`<!doctype html><html><body>
    <main>
      <section><h2>Теория</h2><h1>Сумма углов треугольника</h1></section>
      <section><h2>Карточка А</h2><button>Повторить</button></section>
      <section><h2>Карточка Б</h2><button>Повторить</button></section>
      <section><h2>Инициалы</h2><p>Нужно точно передать геометрию</p></section>
    </main>
  </body></html>`);

  let h1Match = resolveSemanticTarget(win.document, parsed.steps[0].cues[0].target);
  assert.ok(h1Match.element);
  assert.equal(h1Match.element.tagName, 'H1');

  let ambiguous = resolveSemanticTarget(win.document, { exact: 'Повторить' });
  assert.equal(ambiguous.element, null);
  assert.equal(ambiguous.ambiguous, true);
  assert.equal(ambiguous.matches, 2);

  let scoped = resolveSemanticTarget(win.document, { exact: 'Повторить', section: 'Карточка Б' });
  assert.ok(scoped.element);

  let byInitials = resolveSemanticTarget(win.document, { initials: 'НТПГ' });
  assert.ok(byInitials.element);
  assert.equal(byInitials.element.tagName, 'P');
});

test('E-SHOW-01: validates linked course graph and normalizes E-ASSET-01 paths with stroke engine', async () => {
  let graph = parseCourseGraph({
    courseId: 'geometry-7',
    title: 'Геометрия 7 класс',
    modules: [
      {
        id: 'triangles',
        title: 'Треугольники',
        lessons: [
          { id: 'triangle-angles', title: 'Сумма углов', src: './lessons/triangle-angles.show.md' },
          { id: 'exterior-angle', title: 'Внешний угол', src: './lessons/exterior-angle.show.md', requires: ['triangle-angles'] },
        ],
      },
    ],
  });
  assert.equal(graph.modules[0].lessons.length, 2);

  let bad = validateCourseGraph({
    courseId: 'bad',
    modules: [{ id: 'm1', lessons: [{ id: 'a', src: './a.md', requires: ['missing'] }] }],
  });
  assert.equal(bad.valid, false);

  let eAsset01Sample = {
    coordinate_space: [1086, 362],
    paths: [{ component: 3, points: [[100, 100], [300, 100], [300, 200]] }],
  };
  let normalized = normalizeStrokeAsset(eAsset01Sample, { width: 543, height: 181 });
  assert.equal(normalized.length, 1);
  assert.deepEqual(normalized[0][0], { x: 50, y: 50, width: 3.2 });
  assert.deepEqual(normalized[0][1], { x: 150, y: 50, width: 3.2 });

  let win = makeDom('<!doctype html><html><body><svg viewBox="0 0 543 181"></svg></body></html>');
  let svg = attachRect(win.document.querySelector('svg'), { left: 0, top: 0, width: 543, height: 181 });
  let runtime = createShowMdRuntime({
    doc: win.document,
    lesson: parseShowMd('# Test\n\n## [intro] Intro\nHello'),
  });
  assert.equal(runtime.getState().activeMask, 'astro');

  let penPoints = [];
  let res = await runtime.traceSvgStrokes(svg, normalized, {
    onPenMove: (pt) => penPoints.push(pt),
  });
  assert.equal(res.completed, true);
  assert.equal(res.count, 1);
  assert.ok(penPoints.length >= 1);
  assert.ok(svg.querySelector('.showmd-stroke-layer path'));
  runtime.dispose();
});

test('E-SHOW-01: bilingual voice intent, slot extraction, negation, and RU/EN voice ranking', () => {
  let order = matchVoiceIntent("I'd like a medium tea please", {
    expectedIntent: 'order_drink',
    slots: {
      drink: { tea: ['tea', 'чай'], coffee: ['coffee', 'кофе'] },
      size: { small: ['small'], medium: ['medium'], large: ['large'] },
    },
  });
  assert.equal(order.intent, 'order_drink');
  assert.deepEqual(order.slots, { drink: 'tea', size: 'medium' });

  let negated = matchVoiceIntent('not tea, coffee please', {
    expectedIntent: 'order_drink',
    slots: {
      drink: { tea: ['tea'], coffee: ['coffee'] },
    },
  });
  assert.equal(negated.slots.drink, 'coffee');

  let rankedRu = rankSpeechVoices([
    { name: 'Milena', lang: 'ru-RU', localService: true },
    { name: 'Google русский', lang: 'ru-RU', localService: false },
    { name: 'Samantha', lang: 'en-US', localService: true },
  ], 'ru-RU');
  assert.equal(rankedRu[0].name, 'Google русский');
});

test('E-SHOW-02: executes a real CV Show scene through the unified Symbiote UI ShowMD Runtime (fail-soft)', async () => {
  let cvShowMd = `---
id: cv-show-symbiote-ui
lang: ru-RU
---
# CV Show — Symbiote UI

## [symbiote-ui-short | mode=read] Symbiote UI
@focus quote:"Symbiote UI"
@marker underline quote:"Подробнее"
@marker oval missing.optional.target
Посмотрите на эту презентацию. Здесь можно открыть подробности проекта, перейти к исходному коду или выбрать другой раздел.
`;

  let win = makeDom(`<!doctype html><html><body>
    <main>
      <section>
        <h2>Symbiote UI</h2>
        <p>Открытая библиотека компонентов.</p>
        <button>Подробнее</button>
      </section>
    </main>
  </body></html>`);

  for (let el of win.document.querySelectorAll('h2, button, section')) {
    attachRect(el, { left: 100, top: 140, width: 160, height: 42 });
  }

  let lesson = parseShowMd(cvShowMd);
  let diagnostics = [];
  let runtime = createShowMdRuntime({
    doc: win.document,
    lesson,
    onDiagnostic: (entry) => diagnostics.push(entry),
  });

  await runtime.start();
  let state = runtime.getState();
  assert.ok(state.completedSteps.includes('symbiote-ui-short'));
  assert.ok(diagnostics.some((entry) => entry.reason === 'not-found' && entry.spec === 'missing.optional.target'));
  runtime.dispose();
});

test('StrokeEngine standalone instance can be cleared cleanly', () => {
  let win = makeDom('<!doctype html><html><body><svg></svg></body></html>');
  let engine = createStrokeEngine(win.document.querySelector('svg'));
  engine.clear();
});

test('SpeechEngine gates lip/subtitle clock on utterance.onstart and re-anchors on word boundary', async () => {
  let win = makeDom('<!doctype html><html><body><div id="caption"></div></body></html>');
  let captionEl = win.document.querySelector('#caption');
  let clockMs = 1000;
  let spoken = [];
  class FakeUtterance {
    constructor(text) {
      this.text = text;
    }
  }
  let fakeSynth = {
    getVoices: () => [{ name: 'Milena', lang: 'ru-RU', localService: true }],
    speak: (utt) => {
      spoken.push(utt);
    },
    cancel: () => {},
    pause: () => {},
    resume: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  let engine = createSpeechEngine({
    captionEl,
    lang: 'ru-RU',
    synth: fakeSynth,
    UtteranceCtor: FakeUtterance,
    now: () => clockMs,
  });

  let speechDone = engine.speak('Привет мой друг. Второй шаг готов.');
  assert.equal(spoken.length, 1);
  assert.equal(engine.getClock().playing, false, 'lips stay still while synth warms up');
  assert.equal(engine.getClock().positionMs, 0);

  clockMs = 1350;
  assert.equal(engine.getClock().positionMs, 0, 'clock does not drift before onstart');

  spoken[0].onstart();
  assert.equal(engine.getClock().playing, true);

  clockMs = 1520;
  spoken[0].onboundary({ name: 'word', charIndex: 11 });
  let afterBoundaryPos = engine.getClock().positionMs;
  // The estimate eases toward the word start (smoothed, see SMOOTH_TAU_MS) and never runs past it.
  let boundaryTargetMs = engine.getClock().words[2].startMs;
  assert.ok(afterBoundaryPos > 0 && afterBoundaryPos <= boundaryTargetMs, 'eases toward the word start without overshoot');

  engine.setPaused(true);
  clockMs = 2000;
  assert.equal(engine.getClock().playing, false);
  assert.equal(engine.getClock().positionMs, afterBoundaryPos, 'pause freezes clock');

  engine.setPaused(false);
  clockMs = 2100;
  assert.equal(engine.getClock().playing, true);
  assert.ok(engine.getClock().positionMs > afterBoundaryPos);

  spoken[0].onend();
  assert.equal(spoken.length, 2, 'sentence-by-sentence utterance queuing');
  assert.equal(engine.getClock().playing, false, 'gap between sentences holds lips still');

  spoken[1].onstart();
  assert.equal(engine.getClock().playing, true);
  spoken[1].onend();

  let res = await speechDone;
  assert.equal(res.status, 'completed');
  assert.equal(engine.getClock(), null);
});

test('ShowMD Runtime hides overlay cleanly when lesson panel is inactive', () => {
  let win = makeDom('<!doctype html><html><body><div id="anchor"></div></body></html>');
  let anchor = attachRect(win.document.querySelector('#anchor'), { left: 100, top: 600, width: 500, height: 60 });
  let runtime = createShowMdRuntime({
    doc: win.document,
    lesson: parseShowMd('# Test\n\n## [s1] Step 1\nПривет.'),
    resolveAnchor: () => anchor,
  });
  let overlay = win.document.querySelector('.symbiote-presenter-cursor');
  assert.ok(overlay);
  runtime.setOverlayVisible(false);
  assert.equal(overlay.style.display, 'none');
  runtime.setOverlayVisible(true);
  assert.equal(overlay.style.display, '');
  runtime.dispose();
});
