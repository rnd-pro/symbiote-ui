/**
 * The show brings a target into view the way a hand would: the claw lands on the page, closes and pushes the content,
 * so the page moves exactly as far as the hand does. A long way is covered in several pushes. Every scrollable box
 * that holds the target moves with it (article, panel, the window), and the readable area of the lesson (below a
 * sticky header, above a dock) decides where the target is centred. Ported from the CV tour player
 * (src/static-pages/js/tour-player/targetResolution.js).
 */

const HAND_MIN_BUDGET_MS = 600;

function abortError(signal) {
  if (signal?.reason instanceof Error) return signal.reason;
  const error = new Error('Show scroll was aborted');
  error.name = 'AbortError';
  return error;
}

/** A tall target's heading and instruction stay visible: it starts at the top of the area instead of its middle. */
export function resolveScrollAnchor(target) {
  if (!target?.classList?.contains?.('portfolio-tour-target')) return target;
  if ((Number(target.offsetHeight) || 0) > 0) return target;
  const block = target.nextElementSibling;
  if (!block || block.classList?.contains?.('portfolio-tour-target')) return target;
  return (Number(block.offsetHeight) || 0) > 0 ? block : target;
}

/** Every box between the target and the window that can scroll, the window last. */
export function scrollContainers(target, document) {
  let view = document?.defaultView || globalThis;
  let root = document?.scrollingElement || document?.documentElement || null;
  let containers = [];
  let seen = new Set();
  let canScrollAxis = (styleValue) => styleValue === 'auto' || styleValue === 'scroll' || styleValue === 'overlay';
  let add = (element) => {
    if (!element || seen.has(element)) return;
    let style = element !== root && typeof view?.getComputedStyle === 'function'
      ? view.getComputedStyle(element)
      : null;
    let scrollableY = Number(element.scrollHeight) > Number(element.clientHeight) + 1
      && (!style || canScrollAxis(style.overflowY));
    let scrollableX = Number(element.scrollWidth) > Number(element.clientWidth) + 1
      && (!style || canScrollAxis(style.overflowX));
    if (!scrollableY && !scrollableX) return;
    seen.add(element);
    containers.push(element);
  };
  let current = target?.parentElement || target?.getRootNode?.()?.host || null;
  while (current) {
    add(current);
    let next = current.parentElement || current.getRootNode?.()?.host || null;
    if (next === current) break;
    current = next;
  }
  add(root);
  return containers;
}

function offsets(containers) {
  return containers.map((element) => ({
    element,
    left: Number(element.scrollLeft) || 0,
    top: Number(element.scrollTop) || 0,
  }));
}

function applyOffsets(rows, progress) {
  for (const row of rows) {
    row.element.scrollLeft = row.startLeft + (row.endLeft - row.startLeft) * progress;
    row.element.scrollTop = row.startTop + (row.endTop - row.startTop) * progress;
  }
}

function easeInOutCubic(progress) {
  return progress < 0.5
    ? 4 * progress * progress * progress
    : 1 - ((-2 * progress + 2) ** 3) / 2;
}

const easeInOutSine = (progress) => -(Math.cos(Math.PI * progress) - 1) / 2;

/**
 * Where the target should sit: the centre of the readable area, or its top for a target taller than the area.
 * `area` is { top, bottom } in viewport coordinates; null means the whole window.
 */
export function aimFor(rect, area, view) {
  const top = area ? area.top : 0;
  const bottom = area ? area.bottom : (view?.innerHeight || 720);
  const tall = rect.height > (bottom - top) - 24;
  return {
    current: tall ? rect.top : rect.top + rect.height / 2,
    aim: tall ? top + 12 : (top + bottom) / 2,
  };
}

/**
 * Plans the scroll: every container ends where the target is centred in the readable area. The window is moved by the
 * difference between the target and the area's centre (the browser centres it in the whole window).
 */
function planRows(anchor, { document, area }) {
  const view = document?.defaultView || globalThis;
  const containers = scrollContainers(anchor, document);
  if (!containers.length) return [];
  const before = offsets(containers);
  anchor.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
  const after = offsets(containers);
  const root = document?.scrollingElement || document?.documentElement;
  const rect = anchor.getBoundingClientRect();
  const { current, aim } = aimFor(rect, area, view);
  const extra = current - aim;
  const rows = before.map((row, index) => {
    let endTop = after[index]?.top ?? row.top;
    if (row.element === root) endTop += extra;
    return {
      element: row.element,
      startLeft: row.left,
      startTop: row.top,
      endLeft: after[index]?.left ?? row.left,
      endTop: Math.max(0, endTop),
    };
  });
  applyOffsets(rows, 0);
  return rows;
}

/** A plain animated scroll: the target moves to the centre of the readable area. */
export function animateScrollIntoView(target, { document, signal, durationMs = 300, area = null } = {}) {
  if (!target?.scrollIntoView) return Promise.resolve();
  if (signal?.aborted) return Promise.reject(abortError(signal));
  const anchor = resolveScrollAnchor(target);
  const view = document?.defaultView || globalThis;
  const requestFrame = view?.requestAnimationFrame?.bind(view);
  const cancelFrame = view?.cancelAnimationFrame?.bind(view) || (() => {});
  if (!requestFrame) {
    anchor.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
    return Promise.resolve();
  }
  const rows = planRows(anchor, { document, area });
  const reducedMotion = view?.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches === true;
  const duration = reducedMotion ? 0 : Math.max(0, Number(durationMs) || 0);
  if (!duration || rows.every((row) => row.startLeft === row.endLeft && row.startTop === row.endTop)) {
    applyOffsets(rows, 1);
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    let frameId = null;
    let startedAt = null;
    const cleanup = () => signal?.removeEventListener?.('abort', onAbort);
    const onAbort = () => {
      if (frameId !== null) cancelFrame(frameId);
      cleanup();
      reject(abortError(signal));
    };
    const step = (timestamp) => {
      if (signal?.aborted) return onAbort();
      if (startedAt === null) startedAt = timestamp;
      const progress = Math.min(1, Math.max(0, (timestamp - startedAt) / duration));
      applyOffsets(rows, easeInOutCubic(progress));
      if (progress < 1) {
        frameId = requestFrame(step);
        return;
      }
      cleanup();
      resolve();
    };
    signal?.addEventListener?.('abort', onAbort, { once: true });
    frameId = requestFrame(step);
  });
}

/**
 * The claw pushes the page: it lands on the page, grips, pushes the content by its own stroke, lets go and lifts back
 * for the next push. Anything the hand cannot do (no presenter, reduced motion, a short distance) falls back to the
 * plain animated scroll.
 */
export function animateScrollWithHand(target, { document, signal, durationMs = 1800, cursor = null, area = null } = {}) {
  const plain = () => animateScrollIntoView(target, { document, signal, durationMs: Math.min(700, durationMs), area });
  if (!target?.scrollIntoView) return Promise.resolve();
  if (signal?.aborted) return Promise.reject(abortError(signal));
  const view = document?.defaultView || globalThis;
  const requestFrame = view?.requestAnimationFrame?.bind(view);
  const cancelFrame = view?.cancelAnimationFrame?.bind(view) || (() => {});
  const reducedMotion = view?.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches === true;
  if (
    !requestFrame || reducedMotion
    || typeof cursor?.planApproach !== 'function'
    || typeof cursor?.presentCursorFrame !== 'function'
    || typeof cursor?.setGrip !== 'function'
  ) return plain();

  const anchor = resolveScrollAnchor(target);
  const rows = planRows(anchor, { document, area });
  const primary = rows.reduce((best, row) => (
    Math.abs(row.endTop - row.startTop) > Math.abs(best.endTop - best.startTop) ? row : best
  ), rows[0]);
  const delta = primary ? primary.endTop - primary.startTop : 0;
  if (!primary || Math.abs(delta) < 48) {
    applyOffsets(rows, 1);
    return Promise.resolve();
  }

  const root = document?.scrollingElement || document?.documentElement;
  const isPage = primary.element === root;
  const box = isPage
    ? { left: 0, top: 0, width: view.innerWidth, height: view.innerHeight }
    : primary.element.getBoundingClientRect();
  const direction = Math.sign(delta);
  const handX = box.left + box.width * 0.5;
  const total = Math.abs(delta);
  // Comfortable pushes cover about 58% of the panel; a short slot takes fewer, longer ones (at least ~240 ms per push).
  const byReach = Math.ceil(total / (box.height * 0.9));
  const comfortable = Math.ceil(total / (box.height * 0.58));
  const byTime = Math.max(1, Math.floor((durationMs * 0.66) / 240));
  const pushes = Math.max(byReach, Math.min(comfortable, byTime));
  const stroke = total / pushes;
  const handFrom = direction > 0
    ? Math.min(box.top + box.height * 0.96, box.top + box.height * 0.06 + stroke)
    : Math.max(box.top + box.height * 0.04, box.bottom - box.height * 0.06 - stroke);
  const surface = isPage ? anchor : primary.element;
  const point = (y) => cursor.presentCursorFrame?.(surface, { point: { x: handX, y }, preserveInk: true });

  return new Promise((resolve, reject) => {
    let frameId = null;
    let finished = false;
    const done = (settle, value) => {
      if (finished) return;
      finished = true;
      if (frameId !== null) cancelFrame(frameId);
      signal?.removeEventListener?.('abort', onAbort);
      try { cursor.setGrip?.(false); } catch { /* the claw is already gone */ }
      settle(value);
    };
    const onAbort = () => done(reject, abortError(signal));
    signal?.addEventListener?.('abort', onAbort, { once: true });

    // Timeline in ms: approach, then per push: grip, push, release, lift back (not after the last one).
    const approach = cursor.planApproach(surface, { cursor: { x: handX, y: handFrom } });
    const naturalApproachMs = Math.max(0, Number(approach?.durationMs) || 0);
    const approachMs = Math.min(naturalApproachMs, durationMs * 0.34);
    const approachSpeed = approachMs > 0 ? naturalApproachMs / approachMs : 1;
    const room = Math.max(160, durationMs - approachMs);
    const liftMs = Math.min(160, durationMs * 0.1);
    const pushBudget = Math.max(150, room - (pushes - 1) * liftMs);
    const pushMs = Math.max(120, pushBudget / pushes);

    let phase = 'approach';
    let index = 0;
    let phaseStart = null;
    let covered = 0;
    const step = (timestamp) => {
      frameId = null;
      if (finished) return;
      if (signal?.aborted) return onAbort();
      if (phaseStart === null) phaseStart = timestamp;
      const elapsed = timestamp - phaseStart;
      if (phase === 'approach') {
        approach?.render?.(Math.min(elapsed, approachMs) * approachSpeed);
        if (elapsed >= approachMs) { phase = 'push'; phaseStart = timestamp; cursor.setGrip(true); }
      } else if (phase === 'push') {
        const progress = Math.min(1, elapsed / pushMs);
        const moved = stroke * easeInOutSine(progress);
        applyOffsets(rows, Math.min(1, (covered + moved) / total));
        point(handFrom - direction * moved);
        if (progress >= 1) {
          covered += stroke;
          index += 1;
          if (index >= pushes) return done(resolve);
          cursor.setGrip(false);
          phase = 'lift';
          phaseStart = timestamp;
        }
      } else {
        const progress = Math.min(1, elapsed / liftMs);
        point(handFrom - direction * stroke * (1 - easeInOutSine(progress)));
        if (progress >= 1) { phase = 'push'; phaseStart = timestamp; cursor.setGrip(true); }
      }
      frameId = requestFrame(step);
    };
    frameId = requestFrame(step);
  }).then(() => {
    // The claw stays on the page: the gesture that follows approaches from here.
    applyOffsets(rows, 1);
  });
}

/**
 * The one way the show brings anything into view: the claw pushes the page when the slot allows it, otherwise the
 * plain animated scroll.
 */
export function scrollSpaceIntoView(target, { document, signal, cursor = null, budgetMs = 0, durationMs = 300, area = null } = {}) {
  return Number(budgetMs) >= HAND_MIN_BUDGET_MS && cursor
    ? animateScrollWithHand(target, { document, signal, cursor, durationMs: Math.max(360, budgetMs - 350), area })
    : animateScrollIntoView(target, { document, signal, durationMs, area });
}

export { HAND_MIN_BUDGET_MS };
