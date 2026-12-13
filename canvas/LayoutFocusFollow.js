/**
 * Keeps an initial focus on target while a force layout still moves the nodes: the focus
 * runs again on layout ticks (at most once per interval) until the layout is done, the
 * time runs out, or the person takes over with the pointer, the wheel or the keyboard.
 * Works with any graph element that emits `layout-tick` and `layout-done`.
 *
 * @module symbiote-ui/canvas/LayoutFocusFollow
 */

const TAKE_OVER_EVENTS = ['pointerdown', 'wheel', 'keydown', 'manualviewport'];

/**
 * @param {EventTarget} graph
 * @param {object} options
 * @param {() => void} options.focus - applies the focus, for example a fit or a fly-to
 * @param {number} [options.maxMs] - stop following after this time
 * @param {number} [options.intervalMs] - shortest time between two focus runs
 * @returns {() => void} stops following
 */
export function followLayoutFocus(graph, { focus, maxMs = 3000, intervalMs = 200 }) {
  let stopped = false;
  let lastRun = 0;
  /** @type {ReturnType<typeof setTimeout>|undefined} */
  let timer;
  let run = () => {
    lastRun = Date.now();
    focus();
  };
  let onTick = () => {
    if (!stopped && Date.now() - lastRun >= intervalMs) run();
  };
  let onDone = () => {
    if (stopped) return;
    run();
    stop();
  };
  let stop = () => {
    if (stopped) return;
    stopped = true;
    clearTimeout(timer);
    graph.removeEventListener('layout-tick', onTick);
    graph.removeEventListener('layout-done', onDone);
    for (const name of TAKE_OVER_EVENTS) graph.removeEventListener(name, stop, true);
  };
  graph.addEventListener('layout-tick', onTick);
  graph.addEventListener('layout-done', onDone);
  for (const name of TAKE_OVER_EVENTS) graph.addEventListener(name, stop, true);
  timer = setTimeout(stop, maxMs);
  run();
  return stop;
}
