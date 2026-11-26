import { createPresenterCursor } from './presenter-cursor.js';
import { DEFAULT_MASK, MASK_ORDER, MASK_VARIANTS } from './presenter-rig-masks.js';
import { ShowAttentionController } from './show-attention.js';
import { scrollSpaceIntoView } from './show-scroll.js';
import { resolveSemanticTarget } from './show-md-resolver.js';
import { createSpeechEngine } from './show-speech-engine.js';
import { createStrokeEngine } from './show-stroke-engine.js';

/**
 * @param {SVGSVGElement} svgHost
 * @param {{ x: number, y: number }} pt
 * @returns {{ x: number, y: number }}
 */
function svgPointToViewport(svgHost, pt) {
  let rect = svgHost.getBoundingClientRect?.();
  if (!rect || !rect.width || !rect.height) {
    return { x: pt.x, y: pt.y };
  }
  let vb = svgHost.viewBox?.baseVal;
  let vbX = vb?.x || 0;
  let vbY = vb?.y || 0;
  let vbW = vb?.width || rect.width;
  let vbH = vb?.height || rect.height;
  return {
    x: rect.left + ((pt.x - vbX) / vbW) * rect.width,
    y: rect.top + ((pt.y - vbY) / vbH) * rect.height,
  };
}

/**
 * @param {{
 *   doc?: Document,
 *   lesson: { title: string, steps: Array<Record<string, any>>, meta?: Record<string, string> },
 *   resolveTarget?: (targetSpec: string | Record<string, any>) => Element | null,
 *   resolveAnchor?: () => Element | null,
 *   captionEl?: HTMLElement | null,
 *   lang?: string,
 *   mask?: string,
 *   avatarAdapter?: {
 *     setState?: (stateName: string) => void,
 *     setSpeechClock?: (clockFn: () => any) => void,
 *     onCue?: (cue: { type: string, shape?: string, label?: string, quote?: string, element: Element | null, rect: DOMRect | null, mood?: string }) => void,
 *     onCueEnd?: (cue: { type: string }) => void,
 *     dispose?: () => void,
 *   } | null,
 *   onStepChange?: (step: Record<string, any>, index: number, state: Record<string, any>) => void,
 *   onAction?: (cue: Record<string, any>, step: Record<string, any>) => void,
 *   onStrokeCue?: (cue: Record<string, any>, step: Record<string, any>) => void,
 *   onStateChange?: (state: Record<string, any>) => void,
 *   onSpeakingChange?: (speaking: boolean) => void,
 *   onDiagnostic?: (entry: Record<string, any>) => void,
 * }} options
 */
export function createShowMdRuntime({
  doc = typeof document !== 'undefined' ? document : null,
  lesson,
  resolveTarget = null,
  resolveAnchor = null,
  captionEl = null,
  lang = 'ru-RU',
  mask = DEFAULT_MASK,
  avatarAdapter = null,
  individualInk = false,
  onStepChange = null,
  onAction = null,
  onStrokeCue = null,
  onStateChange = null,
  onSpeakingChange = null,
  onDiagnostic = null,
  isStepCredited = null,
  resolveVisibleArea = null,
}) {
  let currentLesson = lesson || { title: '', meta: {}, steps: [] };
  let initialMask = MASK_VARIANTS[mask] ? mask : DEFAULT_MASK;
  let state = {
    index: 0,
    running: false,
    paused: false,
    waitingPractice: false,
    // The next move is the learner's: a practice step waits for its action, a line that does not advance by itself
    // waits for "next". Unlike `waitingPractice` it survives `stop()`, which a page calls to let the presenter go while
    // it waits; a new step, the learner's completed task or the end of the lesson clears it. The robot shows it
    // (visor up, a timer on its face).
    awaitingLearner: false,
    // True while the tutor is at work: a step is being played (its voice and events) or a feedback line is being
    // spoken. A lesson that has just been finished waits for it before it shows its closing card.
    busy: false,
    completedSteps: new Set(),
    activeMask: initialMask,
    avatarMode: avatarAdapter ? 'external' : 'robot',
    subtitles: true,
  };
  let diagnostics = [];

  let recordDiagnostic = (entry) => {
    let record = { at: Date.now(), ...entry };
    diagnostics.push(record);
    if (diagnostics.length > 40) diagnostics.shift();
    if (typeof onDiagnostic === 'function') onDiagnostic(record);
  };

  let externalAdapter = avatarAdapter;
  let currentLang = currentLesson?.meta?.lang || lang;

  let speech = createSpeechEngine({
    captionEl,
    lang: currentLang,
    onVoicesChange: () => emitState(),
    onSpeakingChange: (speaking) => {
      if (externalAdapter?.setState) {
        externalAdapter.setState(speaking ? 'speaking' : (state.waitingPractice ? 'listening' : 'idle'));
      }
      if (typeof onSpeakingChange === 'function') onSpeakingChange(speaking);
    },
  });
  // The room a scroll gesture has in a step: the claw pushes the page only when that much time is there.
  const SCROLL_BUDGET_MS = 1500;
  // The picture against the sound (ms): the actions of a step start this much after the voice is started when positive.
  let syncOffsetMs = 0;
  let runToken = 0;
  // Bumped only by real navigation (step change or stop). A feedback line does not cancel the step flow.
  let navToken = 0;

  let buildRigConfig = (maskName) => ({
    mask: maskName,
    speechClock: () => speech.getClock(),
    isPaused: () => state.paused || !state.running,
    // The robot waits for the learner: visor up, a timer on its face.
    isWaiting: () => state.awaitingLearner && !state.paused,
    subtitles: state.subtitles !== false,
    onMaskChange: (nextMask) => {
      state.activeMask = nextMask;
      emitState();
    },
  });

  let overlayVisible = true;
  const WAND_HOSE_OPTIONS = Object.freeze({ wandLength: 108, sagScale: 0 });

  // With an external avatar, a free-flying magic wand (untethered from the avatar) marks and points on its own,
  // while its movable tip bends and rotates with the direction of travel.
  let resolveHoseAnchor = () => {
    if (!overlayVisible || externalAdapter) return null;
    return typeof resolveAnchor === 'function' ? resolveAnchor() : null;
  };
  let cursor = createPresenterCursor(doc, {
    resolveHoseAnchor,
    presenterRig: externalAdapter ? null : buildRigConfig(state.activeMask),
    hoseOptions: externalAdapter ? WAND_HOSE_OPTIONS : {},
    individualInk,
  });

  if (externalAdapter?.setSpeechClock) {
    externalAdapter.setSpeechClock(() => speech.getClock());
  }

  if (typeof globalThis.requestAnimationFrame === 'function') {
    globalThis.requestAnimationFrame(() => {
      if (overlayVisible) cursor.present?.();
    });
  }

  let attention = new ShowAttentionController({
    cursor,
    resolveTarget: (target) => target,
  });

  const scrollMarkers = new Map();
  let scrollFocus = null;
  let drawingMarker = false;

  let updateAttentionOnScroll = () => {
    if (!overlayVisible || drawingMarker || (scrollMarkers.size === 0 && !scrollFocus)) return;
    attention.reset('scroll');
    // Plan first: a target that left the visible area (scrolled under a header or a dock, or hidden) must lose its ink.
    let markers = [...scrollMarkers.values()].map(({ target, marker, label, gestureId, annotationId }) => {
      let annotation = { marker, label, intent: 'emphasize' };
      let frame = { progress: 1, accumulate: true, ownsCursor: false, gestureId, ...(annotationId ? { annotationId } : {}), ...visibleFrame() };
      let plan = cursor.presentAnnotationFrame?.(target, annotation, { ...frame, planOnly: true });
      return { target, annotation, frame, presented: Boolean(plan?.presented) };
    });
    let focusFrame = scrollFocus ? { mode: 'frame', preserveInk: true, ...visibleFrame() } : null;
    let focusPlan = focusFrame ? cursor.presentFocusFrame?.(scrollFocus, { ...focusFrame, planOnly: true }) : null;
    let someHidden = markers.some((item) => !item.presented) || (focusFrame && !focusPlan?.presented);
    if (someHidden) cursor.clear?.();
    for (let item of markers) {
      if (item.presented) cursor.presentAnnotationFrame(item.target, item.annotation, item.frame);
    }
    if (focusFrame && focusPlan?.presented) {
      cursor.presentFocusFrame(scrollFocus, { ...focusFrame, elapsedMs: focusPlan.durationMs });
    }
  };
  doc?.addEventListener?.('scroll', updateAttentionOnScroll, {
    capture: true,
    passive: true,
  });
  globalThis.addEventListener?.('resize', updateAttentionOnScroll, { passive: true });

  function emitState() {
    if (typeof onStateChange === 'function') {
      onStateChange({
        index: state.index,
        running: state.running,
        paused: state.paused,
        waitingPractice: state.waitingPractice,
        busy: state.busy,
        completedCount: state.completedSteps.size,
        totalSteps: currentLesson.steps.length,
        activeMask: state.activeMask,
        maskLabel: MASK_VARIANTS[state.activeMask]?.label || state.activeMask,
        avatarMode: state.avatarMode,
        muted: speech.isMuted(),
        voice: speech.getVoiceInfo(),
        isFallbackLocalVoice: speech.isFallbackLocalVoice(),
        voices: speech.listVoices(),
      });
    }
  }

  let resolveAnyTarget = (targetSpec) => {
    if (typeof resolveTarget === 'function') {
      return resolveTarget(targetSpec) || null;
    }
    let resolved = resolveSemanticTarget(doc, targetSpec);
    if (!resolved.element) {
      recordDiagnostic({
        kind: 'target-resolution',
        reason: resolved.reason,
        ambiguous: resolved.ambiguous,
        matches: resolved.matches,
        spec: targetSpec,
      });
    }
    return resolved.element;
  };

  let sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  /** An external avatar shows the gesture with its own body: it is told what is shown and where. */
  let announceCue = (type, target, details = {}) => {
    if (!externalAdapter?.onCue) return;
    try {
      externalAdapter.onCue({ type, element: target || null, rect: target?.getBoundingClientRect?.() || null, ...details });
    } catch { /* an avatar that cannot show a gesture does not stop the show */ }
  };
  let announceCueEnd = (type) => {
    try { externalAdapter?.onCueEnd?.({ type }); } catch { /* ignored */ }
  };

  /**
   * The real word times of a recording (`@align`): a list of `{ startMs, endMs }`, or an aligned sequence with the
   * words in `turns[0].words`. Read once; a file that cannot be read gives null and the step is spoken by the voice.
   */
  let wordTimesCache = new Map();
  let loadWordTimes = (url) => {
    if (!wordTimesCache.has(url)) {
      wordTimesCache.set(url, fetch(url).then((response) => (response.ok ? response.json() : null)).then((data) => {
        let list = Array.isArray(data) ? data : data?.turns?.[0]?.words;
        return Array.isArray(list) ? list.map((item) => ({ startMs: item.startMs, endMs: item.endMs })) : null;
      }).catch(() => null));
    }
    return wordTimesCache.get(url);
  };

  let waitWhilePaused = async (token) => {
    while (state.paused && token === runToken) {
      await sleep(80);
    }
  };

  /**
   * The part of the viewport where the lesson is readable (a sticky header or a
   * fixed dock may cover the rest). Null means the whole viewport.
   */
  let visibleArea = () => {
    let area = typeof resolveVisibleArea === 'function' ? resolveVisibleArea() : null;
    if (!area) return null;
    return { left: area.left, top: area.top, right: area.right, bottom: area.bottom };
  };
  let visibleFrame = () => {
    let area = visibleArea();
    return area ? { viewport: { ...area, width: globalThis.innerWidth, height: globalThis.innerHeight } } : {};
  };

  // A target outside the readable area is brought in by the claw's pushes (the same gesture the CV tour uses), or by
  // the plain animated scroll when the presenter cannot move. The area decides where the target is centred.
  let scrollElementIntoView = async (el) => {
    if (!el || typeof el.scrollIntoView !== 'function') return;
    let rect = el.getBoundingClientRect?.();
    if (!rect || (rect.width <= 0 && rect.height <= 0)) return;
    let area = visibleArea();
    let viewH = globalThis.innerHeight || 720;
    let inside = area
      ? rect.top >= area.top && rect.bottom <= area.bottom
      : rect.top >= 96 && rect.bottom <= viewH - 130;
    if (inside) return;
    await scrollSpaceIntoView(el, {
      document: doc,
      cursor,
      budgetMs: SCROLL_BUDGET_MS,
      durationMs: 700,
      area,
    });
  };

  let executeCue = async (cue, step, token) => {
    if (token !== runToken) return;
    await waitWhilePaused(token);
    if (token !== runToken) return;

    if (cue.type === 'action') {
      if (typeof onAction === 'function') onAction(cue, step);
      return;
    }

    if (cue.type === 'stroke') {
      if (typeof onStrokeCue === 'function') onStrokeCue(cue, step);
      return;
    }

    let target = resolveAnyTarget(cue.target);
    if (!target) return;

    try {
      await scrollElementIntoView(target);
      if (token !== runToken) return;
      if (cue.type === 'scroll') {
        announceCue('scroll', target);
        return;
      }

      scrollFocus = cue.type === 'focus' ? target : null;
      announceCue(cue.type, target, { shape: cue.shape || '', label: cue.label || '', quote: cue.quote || '' });

      if (cue.type === 'focus') {
        attention.present({
          mode: 'frame',
          target,
          gestureId: `${step.id}:focus`,
          frame: visibleFrame(),
        });
        await attention.whenSettled();
        if (token !== runToken) return;
        announceCueEnd('focus');
        return;
      }

      if (cue.type === 'marker') {
        let request = {
          mode: 'marker',
          marker: cue.shape || 'underline',
          intent: 'emphasize',
          label: cue.label || undefined,
          target,
          gestureId: `${step.id}:marker:${cue.shape}`,
          // Each drawing is told apart (a step may draw the same shape on several targets): the consumer hides it alone.
          ...(individualInk ? { annotationId: `${step.id}:marker:${cue.shape}:${typeof cue.target === 'string' ? cue.target : JSON.stringify(cue.target)}` } : {}),
          frame: { ...visibleFrame(), ...(individualInk ? { annotationId: `${step.id}:marker:${cue.shape}:${typeof cue.target === 'string' ? cue.target : JSON.stringify(cue.target)}` } : {}) },
        };
        drawingMarker = true;
        try {
          attention.present(request);
          await attention.whenSettled();
        } finally {
          drawingMarker = false;
        }
        if (token !== runToken) return;
        scrollMarkers.set(cue, request);
        announceCueEnd('marker');
        return;
      }

      if (cue.type === 'click') {
        attention.present({
          mode: 'click',
          target,
          gestureId: `${step.id}:click`,
          frame: visibleFrame(),
        });
        await attention.whenSettled();
        if (token !== runToken) return;
        announceCueEnd('click');
        return;
      }

      if (cue.type === 'select') {
        attention.present({
          mode: 'native-selection',
          target,
          quote: cue.quote || undefined,
          gestureId: `${step.id}:select`,
        });
        await attention.whenSettled();
        if (token !== runToken) return;
        announceCueEnd('select');
      }
    } catch (err) {
      recordDiagnostic({ kind: 'cue-error', cueType: cue.type, message: err?.message || 'failed' });
    }
  };

  let runCues = async (step, token) => {
    for (let cue of step.cues || []) {
      if (token !== runToken) return;
      // `@credit` is consumed by the lesson progress contract, not played.
      if (cue.type === 'credit') continue;
      await executeCue(cue, step, token);
      await sleep(160);
    }
  };

  let playStep;
  let speakFeedback;
  let completePracticeStep;

  let playStepInner = async (stepIndex, { autoAdvance = true } = {}) => {
    if (stepIndex < 0 || stepIndex >= currentLesson.steps.length) {
      state.running = false;
      state.paused = false;
      state.waitingPractice = false;
      externalAdapter?.setState?.('idle');
      emitState();
      return;
    }

    runToken += 1;
    navToken += 1;
    let token = runToken;
    let nav = navToken;
    speech.stop();
    announceCueEnd('all');
    scrollFocus = null;
    scrollMarkers.clear();
    attention.clearTransient?.('step-change', { preserveInk: false, preserveCursor: true });

    state.index = stepIndex;
    state.running = true;
    state.paused = false;
    state.waitingPractice = false;
    state.awaitingLearner = false;

    let step = currentLesson.steps[stepIndex];
    if (typeof onStepChange === 'function') onStepChange(step, stepIndex, state);
    emitState();

    let wordTimes = step.audioUrl && step.alignUrl ? await loadWordTimes(step.alignUrl) : null;
    if (token !== runToken) return;
    let cueDelay = Math.max(0, syncOffsetMs);
    let cuePromise = cueDelay
      ? sleep(cueDelay).then(() => (token === runToken ? runCues(step, token) : undefined))
      : runCues(step, token);
    let speechPromise = speech.speak(step.speech, {
      audioUrl: step.audioUrl || '',
      lang: currentLang,
      wordTimes,
    });

    // The move is the learner's from the moment the line has been said (the robot's visor lifts then), not when the
    // last gesture has been drawn.
    let willWait = (step.mode === 'practice' || step.mode === 'assess')
      ? !(typeof isStepCredited === 'function' && isStepCredited(step))
      : !autoAdvance && stepIndex + 1 < currentLesson.steps.length;
    if (willWait) {
      speechPromise.then(() => {
        if (token !== runToken || nav !== navToken || state.index !== stepIndex) return;
        state.awaitingLearner = true;
        emitState();
      });
    }

    await Promise.all([cuePromise, speechPromise]);
    if (token !== runToken || nav !== navToken || state.index !== stepIndex) return;

    // A practice step whose check is already credited is not waited on.
    let isPractice = step.mode === 'practice' || step.mode === 'assess';
    if (isPractice && !(typeof isStepCredited === 'function' && isStepCredited(step))) {
      state.waitingPractice = true;
      state.awaitingLearner = true;
      externalAdapter?.setState?.('listening');
      emitState();
      return;
    }

    state.completedSteps.add(step.id);
    emitState();

    if (autoAdvance && stepIndex + 1 < currentLesson.steps.length) {
      await sleep(340);
      // Delayed advance only while the same lesson run and the same step are still active.
      if (token !== runToken || nav !== navToken || state.index !== stepIndex) return;
      await waitWhilePaused(token);
      if (token !== runToken || nav !== navToken || state.index !== stepIndex) return;
      await playStep(stepIndex + 1, { autoAdvance: true });
    } else if (stepIndex + 1 >= currentLesson.steps.length) {
      state.running = false;
      state.awaitingLearner = false;
      externalAdapter?.setState?.('happy');
      emitState();
    } else {
      // The line is said and does not lead on by itself: the move is the learner's.
      state.awaitingLearner = true;
      emitState();
    }
  };

  // `lang` names the voice of this line when it is not the lesson's own language (a Russian hint in an English lesson).
  let speakFeedbackInner = async (text, targetSpec = '', markerShape = 'underline', mood = 'hint', { lang = '' } = {}) => {
    runToken += 1;
    let token = runToken;
    speech.stop();
    announceCueEnd('all');
    scrollFocus = null;
    scrollMarkers.clear();
    attention.clearTransient?.('feedback', { preserveInk: false, preserveCursor: true });
    state.running = true;
    state.paused = false;
    externalAdapter?.setState?.(mood);
    emitState();

    let target = targetSpec ? resolveAnyTarget(targetSpec) : null;
    let visual = target
      ? executeCue({ type: 'marker', shape: markerShape, target: targetSpec }, { id: 'feedback' }, token)
      : Promise.resolve();
    await Promise.all([visual, speech.speak(text, { lang: lang || currentLang })]);
    if (token !== runToken) return;
    emitState();
  };

  let completePracticeStepInner = async (stepId, feedbackText, targetSpec = '') => {
    let stepIndex = state.index;
    if (currentLesson.steps[stepIndex]?.id !== stepId) return;
    state.completedSteps.add(stepId);
    state.waitingPractice = false;
    state.awaitingLearner = false;
    // Advance navToken so any in-flight playStep on this step yields ownership to
    // this completion and cannot race ahead while feedback is spoken.
    navToken += 1;
    let nav = navToken;
    let feedbackPromise = feedbackText ? speakFeedback(feedbackText, targetSpec, 'oval', 'happy') : null;
    if (feedbackPromise) await feedbackPromise;
    if (nav !== navToken || state.index !== stepIndex) return;
    if (stepIndex + 1 < currentLesson.steps.length) {
      await sleep(280);
      if (nav !== navToken || state.index !== stepIndex) return;
      await playStep(stepIndex + 1, { autoAdvance: true });
    } else {
      state.running = false;
      externalAdapter?.setState?.('happy');
      emitState();
    }
  };

  // The tutor's work is counted while any step or feedback line is in flight, nested calls included (a step that goes on
  // to the next one, a feedback line that is followed by the next step), so `busy` has no gap in between.
  let busyCount = 0;
  let whileBusy = (work) => async (...args) => {
    busyCount += 1;
    if (!state.busy) {
      state.busy = true;
      emitState();
    }
    try {
      return await work(...args);
    } finally {
      busyCount -= 1;
      if (busyCount === 0) {
        state.busy = false;
        emitState();
      }
    }
  };
  playStep = whileBusy(playStepInner);
  speakFeedback = whileBusy(speakFeedbackInner);
  completePracticeStep = whileBusy(completePracticeStepInner);

  let traceSvgStrokes = async (svgHost, strokes, strokeOptions = {}) => {
    let engine = createStrokeEngine(svgHost);
    let followClaw = Boolean(svgHost && cursor?.presentCursorFrame);
    let result = await engine.playStrokes(strokes, {
      ...strokeOptions,
      onPenDown: (pt) => {
        if (followClaw) {
          cursor.setGrip?.(true);
          cursor.presentCursorFrame(svgHost, {
            point: svgPointToViewport(svgHost, pt),
            preserveInk: true,
          });
        }
        strokeOptions.onPenDown?.(pt);
      },
      onPenMove: (pt) => {
        if (followClaw) {
          cursor.presentCursorFrame(svgHost, {
            point: svgPointToViewport(svgHost, pt),
            preserveInk: true,
          });
        }
        strokeOptions.onPenMove?.(pt);
      },
      onPenUp: () => {
        if (followClaw) cursor.setGrip?.(false);
        strokeOptions.onPenUp?.();
      },
    });
    if (followClaw) cursor.setGrip?.(false);
    return { ...result, engine };
  };

  let setAvatarAdapter = (nextAdapter) => {
    externalAdapter = nextAdapter || null;
    state.avatarMode = externalAdapter ? 'external' : 'robot';
    if (externalAdapter?.setSpeechClock) {
      externalAdapter.setSpeechClock(() => speech.getClock());
    }
    cursor.setPresenterRig?.(externalAdapter ? null : buildRigConfig(state.activeMask), externalAdapter ? WAND_HOSE_OPTIONS : {});
    if (overlayVisible) cursor.present?.();
    emitState();
  };

  let setMask = (nextMask) => {
    let normalized = MASK_VARIANTS[nextMask] ? nextMask : DEFAULT_MASK;
    state.activeMask = normalized;
    if (!externalAdapter) {
      cursor.setPresenterRig?.(buildRigConfig(normalized));
      cursor.present?.();
    }
    emitState();
    return normalized;
  };

  let cycleMask = () => {
    let bodyEl = !externalAdapter ? doc?.querySelector?.('.pc-rig-body') : null;
    if (bodyEl && typeof globalThis.MouseEvent === 'function') {
      bodyEl.dispatchEvent(new globalThis.MouseEvent('dblclick', { bubbles: true }));
      return state.activeMask;
    }
    let idx = MASK_ORDER.indexOf(state.activeMask);
    let next = MASK_ORDER[(idx + 1) % MASK_ORDER.length];
    return setMask(next);
  };

  let setLesson = (nextLesson, { resetIndex = true } = {}) => {
    stop();
    currentLesson = nextLesson || { title: '', meta: {}, steps: [] };
    currentLang = currentLesson?.meta?.lang || lang;
    speech.setLang(currentLang);
    if (resetIndex) {
      state.index = 0;
      state.completedSteps.clear();
    }
    emitState();
  };

  let togglePause = () => {
    if (!state.running) {
      playStep(state.index, { autoAdvance: true });
      return;
    }
    state.paused = !state.paused;
    speech.setPaused(state.paused);
    if (state.paused) attention.pause?.();
    else attention.resume?.();
    emitState();
  };

  function stop() {
    scrollFocus = null;
    scrollMarkers.clear();
    runToken += 1;
    navToken += 1;
    speech.stop();
    announceCueEnd('all');
    attention.cancel?.();
    attention.clearMarkers?.();
    cursor.clear?.();
    state.running = false;
    state.paused = false;
    state.waitingPractice = false;
    externalAdapter?.setState?.('idle');
    emitState();
  }

  let setOverlayVisible = (visible) => {
    overlayVisible = Boolean(visible);
    let overlays = [...(doc?.querySelectorAll?.('.symbiote-presenter-cursor') || [])];
    if (!overlayVisible) {
      stop();
      for (let el of overlays) el.style.display = 'none';
      return;
    }
    for (let el of overlays) el.style.display = '';
    if (!externalAdapter) {
      if (typeof globalThis.requestAnimationFrame === 'function') {
        globalThis.requestAnimationFrame(() => {
          if (overlayVisible) cursor.present?.();
        });
      } else {
        setTimeout(() => {
          if (overlayVisible) cursor.present?.();
        }, 0);
      }
    }
  };

  return {
    start: () => playStep(state.index, { autoAdvance: true }),
    playStep,
    repeat: () => playStep(state.index, { autoAdvance: true }),
    next: () => playStep(Math.min(currentLesson.steps.length - 1, state.index + 1), { autoAdvance: true }),
    prev: () => playStep(Math.max(0, state.index - 1), { autoAdvance: true }),
    getCurrentStep: () => currentLesson.steps[state.index] || null,
    togglePause,
    stop,
    setOverlayVisible,
    speakFeedback,
    /** Shifts the picture (mouth, caption, actions) against the sound, in ms: positive = later than the sound. */
    setSyncOffset(ms) {
      syncOffsetMs = Number.isFinite(Number(ms)) ? Math.max(-1500, Math.min(1500, Number(ms))) : 0;
      speech.setSyncOffset?.(syncOffsetMs);
    },
    getSyncOffset: () => syncOffsetMs,
    completePracticeStep,
    traceSvgStrokes,
    setLesson,
    setAvatarAdapter,
    setMask,
    cycleMask,
    getMaskLabel: () => MASK_VARIANTS[state.activeMask]?.label || state.activeMask,
    clearMarkers: () => {
      scrollMarkers.clear();
      attention.clearMarkers?.();
    },
    setMuted: (value) => {
      speech.setMuted(value);
      emitState();
    },
    setVoiceName: (name) => {
      speech.setVoiceName(name);
      emitState();
    },
    setPitch: (value) => speech.setPitch(value),
    listVoices: () => speech.listVoices(),
    isMuted: () => speech.isMuted(),
    // The speech cloud of the flying presenter: the subtitles. Hidden, it stays out of the way of the lesson.
    setSubtitles: (on) => {
      state.subtitles = on !== false;
      cursor.setSubtitles?.(state.subtitles);
      emitState();
    },
    getDiagnostics: () => [...diagnostics],
    getState: () => ({ ...state, completedSteps: [...state.completedSteps] }),
    resolveTarget: resolveAnyTarget,
    cursor,
    dispose: () => {
      doc?.removeEventListener?.('scroll', updateAttentionOnScroll, true);
      globalThis.removeEventListener?.('resize', updateAttentionOnScroll);
      stop();
      cursor.dispose?.();
    },
  };
}

export default createShowMdRuntime;
