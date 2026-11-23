let nextId = 0;
const SVG_NS = 'http://www.w3.org/2000/svg';

const cubicPoint = ([p0, p1, p2, p3], t) => {
  let u = 1 - t;
  return {
    x: u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x,
    y: u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y,
  };
};
const segmentsPath = (segments) => `M${segments[0][0].x} ${segments[0][0].y}${segments.map(([, c1, c2, end]) => ` C${c1.x} ${c1.y} ${c2.x} ${c2.y} ${end.x} ${end.y}`).join('')}`;
const sampleSegments = (segments, count) => Array.from({ length: count + 1 }, (_, index) => {
  let along = index / count * segments.length;
  let segment = Math.min(segments.length - 1, Math.floor(along));
  return cubicPoint(segments[segment], along - segment);
});
// Between the straight and the hanging pose the arm morphs point by point, so
// the default pose is reached by a continuous motion, never a snap.
const blendedPath = (from, to, weight, count = 36) => {
  let a = sampleSegments(from, count);
  let b = sampleSegments(to, count);
  return a.map((point, index) => `${index ? 'L' : 'M'}${point.x + (b[index].x - point.x) * weight} ${point.y + (b[index].y - point.y) * weight}`).join(' ');
};

export function resolvePresenterHoseGeometry({ anchor, cursor, angle = 0, midpoints, reducedMotion = false, mirror = 1, sagScale = 1, hang = 0, sway = null }) {
  let radians = Number(angle) || 0;
  let cos = Math.cos(radians);
  let sin = Math.sin(radians);
  // Keep the cursor hotspot at the actual SVG arrow tip (0,0). The hose meets
  // the drawn tail at (7.4,19.8), the same point used by the arrow outline.
  let attachment = { x: 7.4, y: 19.8 };
  let tail = {
    x: cursor.x + mirror * (attachment.x * cos - attachment.y * sin),
    y: cursor.y + attachment.x * sin + attachment.y * cos,
  };
  let dx = tail.x - anchor.x;
  let dy = tail.y - anchor.y;
  let distance = Math.hypot(dx, dy);
  let tangent = { x: dx / Math.max(1, distance), y: dy / Math.max(1, distance) };
  let reach = Math.min(70, distance * 0.18);
  let sag = reducedMotion ? 0 : Math.min(45, distance * 0.08) * sagScale;
  let baseBend = midpoints?.base || {
    x: anchor.x + dx * 0.34,
    y: anchor.y + dy * 0.34 + sag * 0.18,
  };
  let tipBend = midpoints?.tip || {
    x: anchor.x + dx * 0.68,
    y: anchor.y + dy * 0.68 + sag * 0.82,
  };
  if (sway) {
    // Water drift: the bends swing sideways, the tip more than the base.
    baseBend = { x: baseBend.x - tangent.y * sway.base, y: baseBend.y + tangent.x * sway.base };
    tipBend = { x: tipBend.x - tangent.y * sway.tip, y: tipBend.y + tangent.x * sway.tip };
  }
  let baseReach = Math.min(reach, distance * 0.12);
  let centerReach = Math.min(reach, distance * 0.16);
  let tipReach = Math.min(reach, distance * 0.12);
  let anchorControl = { x: anchor.x + tangent.x * baseReach, y: anchor.y + tangent.y * baseReach };
  let tailControl = {
    x: tail.x - tangent.x * tipReach,
    y: tail.y - tangent.y * tipReach,
  };
  let at = (point, k) => ({ x: point.x + tangent.x * k, y: point.y + tangent.y * k });
  let straightSegments = [
    [anchor, anchorControl, at(baseBend, -baseReach), baseBend],
    [baseBend, at(baseBend, centerReach), at(tipBend, -centerReach), tipBend],
    [tipBend, at(tipBend, tipReach), tailControl, tail],
  ];
  // A hanging arm leaves its connector level and bends progressively more
  // toward the claw, like a cable stiff at the base and limp at the end.
  let hangSegments = [[
    anchor,
    { x: anchor.x - mirror * Math.abs(dx) * 0.85, y: anchor.y + (sway?.base || 0) },
    { x: tail.x + (sway?.tip || 0), y: tail.y - Math.abs(dy) * 0.4 },
    tail,
  ]];
  let weight = Math.max(0, Math.min(1, Number(hang) || 0));
  return {
    tail,
    center: cursor,
    distance,
    baseBend,
    tipBend,
    anchorControl,
    tailControl,
    hosePath: weight <= 0 ? segmentsPath(straightSegments)
      : weight >= 1 ? segmentsPath(hangSegments)
        : blendedPath(straightSegments, hangSegments, weight),
    portPath: `M${anchor.x} ${anchor.y - 4} V${anchor.y + 4}`,
  };
}

// Robot claw: two angular fingers (a simple chevron each) meet at the cursor
// hotspot (0,0) and are hinged at the hose attachment point. `closure` 0 is
// fully open, 1 is closed on the hotspot.
const CLAW_WRIST = { x: 7.4, y: 19.8 };
const CLAW_FINGER_WIDTH = 3.6;
const CLAW_HINGE_RADIUS = 5;

export function resolvePresenterClawPaths(closure = 0) {
  let c = Math.max(0, Math.min(1, Number(closure) || 0));
  let open = 1 - c;
  let length = Math.hypot(CLAW_WRIST.x, CLAW_WRIST.y);
  let ux = -CLAW_WRIST.x / length;
  let uy = -CLAW_WRIST.y / length;
  let nx = -uy;
  let ny = ux;
  let at = (along, side) => {
    let x = CLAW_WRIST.x + ux * along + nx * side;
    let y = CLAW_WRIST.y + uy * along + ny * side;
    return `${x.toFixed(2)} ${y.toFixed(2)}`;
  };
  return [1, -1].map((side) => (
    `M${at(0, side * 2.4)} L${at(length * 0.46, side * (4.4 + 5.4 * open))} L${at(length, side * (0.9 + 5.8 * open))}`
  ));
}

// `side` picks which edge of the anchor the hose leaves from: a flying body
// carries one hose on each side. `wandLength` turns the hose into a free-flying
// wand of fixed length (px) that has no body tether and bends its tip with motion.
export default function createPresenterHose(overlay, resolveAnchor, { side = 'left', rigid = false, sagScale, wandLength = 0, before = null } = {}) {
  let isWand = Number(wandLength) > 0;
  let rodLength = isWand ? Number(wandLength) : 0;
  let outward = side === 'right' ? 1 : -1;
  // The claw is drawn for a hose leaving the left edge; the right arm is its
  // mirror image, so both arms share the same physics and attachment.
  let mirror = side === 'right' ? -1 : 1;
  // A telescopic hose barely sags: it stays nearly straight at the base.
  let bendScale = Number.isFinite(sagScale) ? sagScale : (isWand ? 0 : rigid ? 0.3 : 1);
  let hanging = false;
  let wave = 0;
  let wavePhase = side === 'right' ? 2.1 : 0;
  let hangWeight = 0;
  let anchorPoint = (rect) => ({
    x: side === 'right' ? rect.right : rect.left,
    y: rect.top + rect.height / 2,
  });
  let doc = overlay.ownerDocument;
  let win = doc.defaultView;
  let svg = doc.createElementNS(SVG_NS, 'svg');
  let id = `presenter-hose-${++nextId}`;
  // Keep the hose in the overlay's stacking context: a negative child falls
  // behind the viewport and disappears, while this source order keeps it
  // below the cursor, marquee, ink, and click feedback. A robot arm (`before`:
  // the robot body) goes just under its body instead, so it lies above the ink.
  // The light outline of a robot arm is translucent, like the ring of its body: the page shows through.
  svg.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;overflow:visible;z-index:0;pointer-events:none';
  if (isWand) {
    // Free-flying pointer wand: tapered straight shaft with a bright tip at (0,0)
    // and no claw fingers. The butt end lags behind motion on a spring, tilting the rod.
    svg.innerHTML = `<defs><filter id="${id}" x="-50%" y="-50%" width="200%" height="200%"
      color-interpolation-filters="sRGB"><feMorphology in="SourceAlpha" operator="dilate"
      radius="1.6" result="grown"/><feGaussianBlur in="grown" stdDeviation="0.5" result="expanded"/>
      <feFlood flood-color="var(--presenter-hose-outline, #fff)" flood-opacity="0.88" result="color"/>
      <feComposite in="color" in2="expanded" operator="in"/>
      <feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>
      <g filter="url(#${id})" stroke-linecap="round" stroke-linejoin="round">
      <path data-ripple fill="none" stroke-width="2" stroke="var(--presenter-hose-accent, #ff6237)"/>
      <ellipse data-wand-shadow fill="rgba(0,0,0,0.18)" stroke="none"/>
      <path data-wand-shaft fill="var(--presenter-hose-ink, #22251f)" stroke="none"/>
      <path data-wand-ferrule fill="var(--presenter-hose-accent, #ff6237)" stroke="none"/>
      <circle data-wand-tip r="3.4" fill="var(--presenter-hose-accent, #ff6237)" stroke="var(--presenter-hose-ink, #22251f)" stroke-width="1.2"/>
      </g>
      <path data-wand-grab fill="none" stroke="rgba(0,0,0,0.001)" stroke-width="26" stroke-linecap="round" style="pointer-events:stroke;cursor:grab;touch-action:none"/>`;
  } else {
    svg.innerHTML = `<defs><filter id="${id}" x="-50%" y="-50%" width="200%" height="200%"
      color-interpolation-filters="sRGB"><feMorphology in="SourceAlpha" operator="dilate"
      radius="2" result="grown"/>${rigid ? '<feGaussianBlur in="grown" stdDeviation="0.55" result="expanded"/>' : '<feOffset in="grown" result="expanded"/>'}<feFlood flood-color="var(--presenter-hose-outline, var(--presenter-hose-accent, #ff6237))"
      flood-opacity="${rigid ? 0.68 : 1}" result="color"/><feComposite in="color" in2="expanded" operator="in"/>
      <feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>
      <g filter="url(#${id})" fill="var(--presenter-hose-ink, #22251f)"
      stroke="var(--presenter-hose-ink, #22251f)" stroke-linecap="round"
      stroke-linejoin="round"><path data-ripple fill="none" stroke-width="2"
      stroke="var(--presenter-hose-accent, #ff6237)"/><path data-hose fill="none" stroke-width="7" stroke-dasharray="3 8" stroke-linecap="butt"/>
      <path data-port stroke-width="6"/><g data-arrow fill="none" stroke-width="${CLAW_FINGER_WIDTH}"><path data-claw-finger/><path data-claw-finger/>
      <circle data-claw-hinge cx="${CLAW_WRIST.x}" cy="${CLAW_WRIST.y}" r="${CLAW_HINGE_RADIUS}" fill="var(--presenter-hose-ink, #22251f)" stroke="none"/></g></g>`;
  }
  overlay.insertBefore(svg, before && before.parentNode === overlay ? before : overlay.firstChild);
  let hose = svg.querySelector('[data-hose]');
  // Robot arms carry a denser stripe pattern than the player hose.
  if (rigid && hose) hose.setAttribute('stroke-dasharray', '3 4.5');
  let port = svg.querySelector('[data-port]');
  let arrow = svg.querySelector('[data-arrow]');
  let fingers = [...svg.querySelectorAll('[data-claw-finger]')];
  let wandShaft = svg.querySelector('[data-wand-shaft]');
  let wandFerrule = svg.querySelector('[data-wand-ferrule]');
  let wandTip = svg.querySelector('[data-wand-tip]');
  let wandShadow = svg.querySelector('[data-wand-shadow]');
  let wandGrab = svg.querySelector('[data-wand-grab]');
  let wandDrag = null;
  let ripple = svg.querySelector('[data-ripple]');
  // Environments without `matchMedia` (SSR, linkedom, older hosts) still get a
  // hose; they simply never report a reduced-motion preference.
  let media = typeof win?.matchMedia === 'function'
    ? win.matchMedia('(prefers-reduced-motion: reduce)')
    : { matches: false, addEventListener() {}, removeEventListener() {} };
  let frame = 0;
  let last = 0;
  let position = null;
  let bends = {
    base: { x: 0, y: 0, vx: 0, vy: 0 },
    tip: { x: 0, y: 0, vx: 0, vy: 0 },
  };
  let angle = 0;
  let prevPosition = null;
  const WAND_DEFAULT_DIR = Object.freeze({ x: -0.58, y: -0.82 });
  let wandRestDir = { ...WAND_DEFAULT_DIR };
  let wandButt = null;
  // Where the shaft lies is chosen against the page: the wand leans toward the side that covers the least text
  // and the fewest controls, so it never lies across what the tutor points at or what the learner must read.
  let wandPlan = { x: NaN, y: NaN, at: -1e9 };
  let wandDoc = overlay.ownerDocument;
  let wandCoversContent = (x, y) => {
    let element = wandDoc.elementFromPoint?.(x, y);
    if (!element || element === wandDoc.documentElement || element === wandDoc.body) return false;
    if (element.closest('canvas')) return false;
    if (element.matches('button, input, textarea, select, a, img, label, svg, svg *, [role="button"], [data-show-target]')) return true;
    for (let node of element.childNodes) if (node.nodeType === 3 && node.nodeValue.trim()) return true;
    // A label drawn by CSS (a speaker's name from an attribute) is text on the page as well.
    for (let pseudo of ['::before', '::after']) {
      let content = win.getComputedStyle?.(element, pseudo)?.content;
      if (content && content !== 'none' && content !== 'normal' && content !== '""' && content !== "''") return true;
    }
    return false;
  };
  let wandShaftCost = (tipX, tipY, dir) => {
    // `dir` points from the butt to the tip: the shaft runs from the tip along `-dir`.
    let reach = rodLength;
    let endX = tipX - dir.x * reach;
    let endY = tipY - dir.y * reach;
    let width = win.innerWidth || 0;
    let height = win.innerHeight || 0;
    let margin = 12;
    let outside = endX < margin || endY < margin || endX > width - margin || endY > height - margin;
    let hits = 0;
    for (let t = 0.2; t <= 1.001; t += 0.1) {
      if (wandCoversContent(tipX - dir.x * reach * t, tipY - dir.y * reach * t)) hits += 1;
    }
    return hits * 10 + (outside ? 25 : 0);
  };
  let chooseWandDirection = (tipX, tipY, time) => {
    if (!isWand || !Number.isFinite(tipX) || !wandDoc.elementFromPoint) return;
    if (time - wandPlan.at < 120) return;
    if (Math.hypot(tipX - wandPlan.x, tipY - wandPlan.y) < 6) return;
    wandPlan = { x: tipX, y: tipY, at: time };
    let base = Math.atan2(WAND_DEFAULT_DIR.y, WAND_DEFAULT_DIR.x);
    let current = wandShaftCost(tipX, tipY, wandRestDir);
    if (current < 10) return;
    let best = null;
    for (let step = 0; step < 16; step += 1) {
      let turn = step * Math.PI / 8;
      let angle = base + turn;
      let dir = { x: Math.cos(angle), y: Math.sin(angle) };
      let drift = Math.min(turn, 2 * Math.PI - turn);
      let cost = wandShaftCost(tipX, tipY, dir) + drift * 1.5;
      if (!best || cost < best.cost) best = { cost, dir };
    }
    if (best && best.cost + 5 < current) wandRestDir = best.dir;
  };
  let wandVel = { x: 0, y: 0 };
  let wandHover = { active: false, perch: null, vel: { x: 0, y: 0 }, idleTime: 0, weight: 0 };
  let gripTarget = 0;
  let grip = 0;
  let clickPosition = null;
  let clickStarted = 0;
  let clickElapsed = null;
  let disposed = false;
  let returningHome = false;
  let returnSpeed = 0;
  let returnFast = false;
  let homeResolver = null;
  let homePromise = Promise.resolve(Object.freeze({ status: 'home' }));

  let finishHome = (status) => {
    if (!homeResolver) return;
    let resolve = homeResolver;
    homeResolver = null;
    resolve(Object.freeze({ status }));
  };

  let beginHomeReturn = () => {
    if (!homeResolver) {
      homePromise = new Promise((resolve) => { homeResolver = resolve; });
    }
    return homePromise;
  };

  let hasAnchorRect = (rect) => Boolean(rect) && Number.isFinite(rect.left) && Number.isFinite(rect.top)
    && (rect.width > 0 || rect.height > 0 || (rect.width === 0 && rect.height === 0 && (rect.left !== 0 || rect.top !== 0)));
  let observedRect = null;
  let draw = (time) => {
    frame = 0;
    if (disposed || !position || !overlay.isConnected) return;
    let rect = isWand ? null : resolveAnchor()?.getBoundingClientRect();
    let anchorChanged = rect && observedRect
      && (rect.left !== observedRect.left || rect.top !== observedRect.top
        || rect.width !== observedRect.width || rect.height !== observedRect.height);
    observedRect = rect;
    let visible = isWand || hasAnchorRect(rect);
    svg.style.display = visible && !doc.hidden ? '' : 'none';
    if (!visible || doc.hidden) {
      if (!visible && returningHome) {
        returningHome = false;
        finishHome('anchor-unavailable');
      }
      return;
    }
    let dt = Math.min(Math.max((time - last) / 1000, 0.001), 0.032);
    last = time;
    if (isWand) {
      if (returningHome) {
        returningHome = false;
        finishHome('home');
        // Like the flying robot presenter, the wand does not vanish on idle: it
        // glides to a nearby perch inside the viewport and gently hovers there.
        let viewW = win?.innerWidth || doc.documentElement?.clientWidth || 1280;
        let viewH = win?.innerHeight || doc.documentElement?.clientHeight || 800;
        let margin = 36;
        let preferRight = position.x + 140 < viewW - margin;
        let perchX = Math.max(margin, Math.min(viewW - margin, position.x + (preferRight ? 42 : -42)));
        let perchY = Math.max(margin + 24, Math.min(viewH - margin, position.y - 24));
        wandHover.active = true;
        wandHover.perch = { x: perchX, y: perchY };
        wandHover.vel = { x: 0, y: 0 };
        gripTarget = 0;
      }
      if (wandHover.active && wandHover.perch) {
        if (media.matches) {
          position = { ...wandHover.perch };
        } else {
          // Soft underdamped spring to the perch (same feel as presenter-rig.js SPRING).
          for (let axis of ['x', 'y']) {
            let force = (wandHover.perch[axis] - position[axis]) * 11 - wandHover.vel[axis] * 4.6;
            wandHover.vel[axis] += force * dt;
            position[axis] += wandHover.vel[axis] * dt;
          }
        }
      }
      if (!media.matches && gripTarget === 0 && !returningHome) wandHover.idleTime += dt;
      else wandHover.idleTime = 0;
      let hovering = !media.matches && !wandDrag && (wandHover.active || (gripTarget === 0 && wandHover.idleTime >= 0.2));
      let weightGoal = hovering ? 1 : 0;
      wandHover.weight = media.matches || Math.abs(weightGoal - wandHover.weight) < 0.004
        ? weightGoal
        : wandHover.weight + (weightGoal - wandHover.weight) * (1 - Math.exp(-dt * (hovering ? 2.4 : 14)));
      // Idle hover bob & drift matching the robot presenter's floating motion.
      let hoverBob = wandHover.weight * (Math.sin(time / 900) * 4 + Math.sin(time / 1700) * 3);
      let hoverDrift = wandHover.weight * (Math.cos(time / 1250) * 3.5);
      let hoverSway = wandHover.weight * (Math.sin(time / 1100) * 0.06);
      let renderX = position.x + hoverDrift;
      let renderY = position.y + hoverBob;
      // The wand tip sits at `position` (hotspot). Its butt end rests at `rodLength`
      // along `-wandRestDir`, and trails behind tip movement on a damped spring so
      // the wand tilts naturally into every stroke and settles back when still.
      let mvX = prevPosition ? renderX - prevPosition.x : 0;
      let mvY = prevPosition ? renderY - prevPosition.y : 0;
      prevPosition = { x: renderX, y: renderY };
      chooseWandDirection(renderX, renderY, time);
      let goalButt = {
        x: renderX - wandRestDir.x * rodLength - mvX * 2.4,
        y: renderY - wandRestDir.y * rodLength - mvY * 2.4,
      };
      if (!wandButt || media.matches) {
        wandButt = { x: renderX - wandRestDir.x * rodLength, y: renderY - wandRestDir.y * rodLength };
        wandVel = { x: 0, y: 0 };
      } else {
        let step = dt / 4;
        for (let i = 0; i < 4; i++) {
          for (let axis of ['x', 'y']) {
            wandVel[axis] += ((goalButt[axis] - wandButt[axis]) * 180 - wandVel[axis] * 22) * step;
            wandButt[axis] += wandVel[axis] * step;
          }
        }
        // Keep the wand a rigid rod of fixed length `rodLength` from the tip.
        let bdx = wandButt.x - renderX;
        let bdy = wandButt.y - renderY;
        let bLen = Math.hypot(bdx, bdy) || 1;
        wandButt.x = renderX + (bdx / bLen) * rodLength;
        wandButt.y = renderY + (bdy / bLen) * rodLength;
      }
      // Raised vs lowered wand = open vs closed claw (`grip`: 0 = lifted above the
      // page while travelling, 1 = pressed down onto the hotspot while marking/holding).
      grip = media.matches || Math.abs(gripTarget - grip) < 0.004
        ? gripTarget
        : grip + (gripTarget - grip) * (1 - Math.exp(-dt * 22));
      let lift = 1 - grip;
      let tipX = renderX + lift * 14;
      let tipY = renderY - lift * 14;
      // Compute rigid direction from tip to spring-lagged butt, then raise both
      // ends smoothly so the wand lifts off the page while keeping exact `rodLength`.
      let rawDx = wandButt.x - renderX;
      let rawDy = wandButt.y - renderY;
      let rawLen = Math.hypot(rawDx, rawDy) || 1;
      // Lifting also tilts the handle slightly higher (+10deg pitch feel) plus gentle idle sway.
      let tiltRad = lift * 0.18 + hoverSway;
      let cosT = Math.cos(tiltRad);
      let sinT = Math.sin(tiltRad);
      let bx = (rawDx / rawLen) * cosT - (rawDy / rawLen) * sinT;
      let by = (rawDx / rawLen) * sinT + (rawDy / rawLen) * cosT;
      let ux = -bx;
      let uy = -by;
      let nx = -uy;
      let ny = ux;
      let pt = (distFromTip, sideOffset) => `${(tipX - ux * distFromTip + nx * sideOffset).toFixed(2)} ${(tipY - uy * distFromTip + ny * sideOffset).toFixed(2)}`;
      // Soft shadow on the page under the hotspot grows and softens as the wand lifts.
      wandShadow.setAttribute('cx', renderX.toFixed(2));
      wandShadow.setAttribute('cy', (renderY + 2).toFixed(2));
      wandShadow.setAttribute('rx', (2.5 + lift * 6).toFixed(2));
      wandShadow.setAttribute('ry', (1.2 + lift * 2.6).toFixed(2));
      wandShadow.setAttribute('opacity', (0.06 + lift * 0.24).toFixed(2));
      // Tapered pointer wand: thick rounded handle at butt, slender tip with accent collar.
      let ferruleLen = Math.min(20, rodLength * 0.22);
      wandShaft.setAttribute('d', `M${pt(ferruleLen, 2.2)} L${pt(rodLength, 4.6)} A4.6 4.6 0 1 1 ${pt(rodLength, -4.6)} L${pt(ferruleLen, -2.2)} Z`);
      wandFerrule.setAttribute('d', `M${pt(2, 1.4)} L${pt(ferruleLen, 2.5)} L${pt(ferruleLen, -2.5)} L${pt(2, -1.4)} Z`);
      wandGrab?.setAttribute('d', `M${tipX.toFixed(2)} ${tipY.toFixed(2)} L${pt(rodLength, 0)}`);
      wandTip.setAttribute('cx', tipX.toFixed(2));
      wandTip.setAttribute('cy', tipY.toFixed(2));
      wandTip.setAttribute('r', (3.1 + grip * 1.1).toFixed(2));
      if (clickPosition) {
        let age = clickElapsed ?? time - clickStarted;
        let radius = 15 + age * 0.05;
        ripple.setAttribute('d', age < 550
          ? `M${clickPosition.x - radius} ${clickPosition.y}
            a${radius} ${radius} 0 1 0 ${radius * 2} 0
            a${radius} ${radius} 0 1 0 -${radius * 2} 0`
          : '');
        ripple.setAttribute('opacity', String(Math.max(0, 1 - age / 550)));
        if (age >= 550) clickPosition = null;
      }
      let restButt = { x: renderX - wandRestDir.x * rodLength, y: renderY - wandRestDir.y * rodLength };
      let wandSettled = Math.hypot(wandButt.x - restButt.x, wandButt.y - restButt.y) < 0.15
        && Math.hypot(wandVel.x, wandVel.y) < 0.5;
      if ((!media.matches && (wandHover.active || gripTarget === 0 || wandHover.weight > 0)) || (!wandSettled && !media.matches) || (clickPosition && clickElapsed === null) || grip !== gripTarget) {
        frame = win.requestAnimationFrame(draw);
      }
      return;
    }
    let anchor = anchorPoint(rect);
    if (returningHome) {
      let home = { x: anchor.x + outward * 22, y: anchor.y };
      let dx = home.x - position.x;
      let dy = home.y - position.y;
      let distance = Math.hypot(dx, dy);
      // Limit speed and acceleration, and brake before the dock.
      let [maxSpeed, acceleration] = returnFast ? [4200, 16000] : [550, 1100];
      let targetSpeed = Math.min(maxSpeed, Math.sqrt(2 * acceleration * distance));
      returnSpeed += Math.max(-acceleration * dt, Math.min(acceleration * dt, targetSpeed - returnSpeed));
      let travel = dt * returnSpeed;
      if (distance <= travel || distance < 1) {
        position = home;
        returningHome = false;
      } else if (distance > 0) {
        position = { x: position.x + dx / distance * travel, y: position.y + dy / distance * travel };
      }
    }
    let wanted = Math.atan2(position.y - anchor.y, mirror * (position.x - anchor.x)) + Math.PI / 2;
    let delta = Math.atan2(Math.sin(wanted - angle), Math.cos(wanted - angle));
    angle += media.matches ? delta : delta * (1 - Math.exp(-dt * 12));
    let cos = Math.cos(angle);
    let sin = Math.sin(angle);
    let desired = resolvePresenterHoseGeometry({ anchor, cursor: position, angle, reducedMotion: media.matches, mirror, sagScale: bendScale, hang: hangWeight });
    // A rigid (telescopic) hose has no springy bends: its length follows the
    // distance to the claw and it never trails behind like a tail.
    if (rigid) {
      for (let name of ['base', 'tip']) {
        Object.assign(bends[name], desired[`${name}Bend`], { vx: 0, vy: 0 });
      }
    }
    let step = dt / 4;
    for (let i = 0; i < 4; i++) {
      for (let [name, stiffness, damping] of [['base', 360, 36], ['tip', 170, 26]]) {
        let node = bends[name];
        for (let axis of ['x', 'y']) {
          let velocity = axis === 'x' ? 'vx' : 'vy';
          node[velocity] += ((desired[`${name}Bend`][axis] - node[axis]) * stiffness - node[velocity] * damping) * step;
          node[axis] += node[velocity] * step;
        }
      }
    }
    let settled = ['base', 'tip'].every((name) => (
      Math.hypot(bends[name].x - desired[`${name}Bend`].x, bends[name].y - desired[`${name}Bend`].y) < 0.05
      && Math.hypot(bends[name].vx, bends[name].vy) < 0.1
    )) && Math.abs(delta) < 0.001;
    if (settled || media.matches) {
      for (let name of ['base', 'tip']) {
        Object.assign(bends[name], desired[`${name}Bend`], { vx: 0, vy: 0 });
      }
      angle = wanted;
    }
    if (!returningHome && settled) finishHome('home');
    let hangGoal = hanging ? 1 : 0;
    hangWeight = media.matches ? hangGoal : hangWeight + (hangGoal - hangWeight) * (1 - Math.exp(-dt / 0.4));
    if (Math.abs(hangGoal - hangWeight) < 0.004) hangWeight = hangGoal;
    let geometry = resolvePresenterHoseGeometry({
      anchor,
      cursor: position,
      angle,
      midpoints: { base: bends.base, tip: bends.tip },
      reducedMotion: media.matches,
      mirror,
      sagScale: bendScale, hang: hangWeight,
      sway: wave > 0 && !media.matches
        ? { base: wave * 0.1 * Math.sin(time / 520 + wavePhase), tip: wave * 1.3 * Math.sin(time / 380 + wavePhase + 1.3) }
        : null,
    });
    hose.setAttribute('d', geometry.hosePath);
    port.setAttribute('d', isWand ? '' : geometry.portPath);
    arrow.setAttribute('transform', `translate(${geometry.center.x} ${geometry.center.y}) scale(${mirror} 1) rotate(${angle * 180 / Math.PI})`);
    grip = media.matches || Math.abs(gripTarget - grip) < 0.004
      ? gripTarget
      : grip + (gripTarget - grip) * (1 - Math.exp(-dt * 22));
    resolvePresenterClawPaths(grip).forEach((d, index) => fingers[index].setAttribute('d', d));
    if (clickPosition) {
      let age = clickElapsed ?? time - clickStarted;
      let radius = 15 + age * 0.05;
      ripple.setAttribute('d', age < 550
        ? `M${clickPosition.x - radius} ${clickPosition.y}
          a${radius} ${radius} 0 1 0 ${radius * 2} 0
          a${radius} ${radius} 0 1 0 -${radius * 2} 0`
        : '');
      ripple.setAttribute('opacity', String(Math.max(0, 1 - age / 550)));
      if (age >= 550) clickPosition = null;
    }
    if (anchorChanged || (!settled && !media.matches) || (wave > 0 && !media.matches) || hangWeight !== (hanging ? 1 : 0) || (clickPosition && clickElapsed === null) || returningHome
      || grip !== gripTarget) {
      frame = win.requestAnimationFrame(draw);
    }
  };
  let observer = null;
  let observedAnchor = null;
  let syncAnchorObserver = () => {
    let anchor = resolveAnchor();
    let obsTarget = anchor?.nodeType === 1 ? anchor : null;
    if (obsTarget === observedAnchor) return;
    if (observedAnchor) observer?.unobserve(observedAnchor);
    observedAnchor = obsTarget;
    if (observedAnchor) observer?.observe(observedAnchor);
  };
  let wake = () => {
    syncAnchorObserver();
    last = win.performance.now();
    if (!frame && position && !disposed) frame = win.requestAnimationFrame(draw);
  };
  observer = win.ResizeObserver ? new win.ResizeObserver(wake) : null;
  observer?.observe(doc.documentElement);
  if (doc.body) observer?.observe(doc.body);
  syncAnchorObserver();
  win.addEventListener('resize', wake);
  doc.addEventListener('scroll', wake, true);
  doc.addEventListener('visibilitychange', wake);
  media.addEventListener?.('change', wake);
  // The wand can be grabbed and moved like the robot: it stays where it is dropped until the show sends it on.
  if (isWand && wandGrab) {
    let clampTo = (value, max) => Math.max(8, Math.min(Math.max(8, max - 8), value));
    wandGrab.addEventListener('pointerdown', (event) => {
      if (disposed || !position || (event.button || 0) !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      try { wandGrab.setPointerCapture?.(event.pointerId); } catch { /* synthetic or already-ended pointer */ }
      if (returningHome) finishHome('interrupted');
      returningHome = false;
      wandHover.active = false;
      wandDrag = { id: event.pointerId, dx: position.x - event.clientX, dy: position.y - event.clientY };
      wandGrab.style.cursor = 'grabbing';
      wake();
    });
    wandGrab.addEventListener('pointermove', (event) => {
      if (!wandDrag || event.pointerId !== wandDrag.id) return;
      event.stopPropagation();
      position = {
        x: clampTo(event.clientX + wandDrag.dx, win.innerWidth || 0),
        y: clampTo(event.clientY + wandDrag.dy, win.innerHeight || 0),
      };
      wake();
    });
    let dropWand = (event) => {
      if (!wandDrag || event.pointerId !== wandDrag.id) return;
      event.stopPropagation();
      try { wandGrab.releasePointerCapture?.(wandDrag.id); } catch { /* already released */ }
      wandDrag = null;
      wandGrab.style.cursor = 'grab';
      wandHover = { active: true, perch: { ...position }, vel: { x: 0, y: 0 }, idleTime: 0, weight: wandHover.weight };
      wake();
    };
    wandGrab.addEventListener('pointerup', dropWand);
    wandGrab.addEventListener('pointercancel', dropWand);
    wandGrab.addEventListener('click', (event) => event.stopPropagation());
  }

  return {
    getPosition() { return position && { ...position }; },
    isIdle() { return isWand && (!position || wandHover.active); },
    present() {
      if (!isWand || disposed || position) return;
      let viewW = win?.innerWidth || doc.documentElement?.clientWidth || 1280;
      let viewH = win?.innerHeight || doc.documentElement?.clientHeight || 800;
      let perchX = Math.round(Math.min(viewW - 48, Math.max(48, viewW * 0.78)));
      let perchY = Math.round(Math.min(viewH - 120, Math.max(120, viewH * 0.36)));
      position = { x: perchX, y: perchY };
      prevPosition = { ...position };
      wandButt = { x: perchX - wandRestDir.x * rodLength, y: perchY - wandRestDir.y * rodLength };
      wandVel = { x: 0, y: 0 };
      wandHover = { active: true, perch: { x: perchX, y: perchY }, vel: { x: 0, y: 0 }, idleTime: 1, weight: 1 };
      gripTarget = 0;
      grip = 0;
      overlay.classList.add('is-visible');
      wake();
    },
    // A parked arm droops under its own weight instead of staying straight.
    // Amplitude (px) of the water-like undulation along the arm.
    setWave(amount) { let next = Math.max(0, Number(amount) || 0); if (next !== wave) { wave = next; wake(); } },
    setHang(value) { if (hanging !== (value === true)) { hanging = value === true; wake(); } },
    // Redraw after the anchor moved without a resize (a flying body).
    refresh: wake,
    // Retracted rest point: the claw is folded into the player edge until the
    // first gesture extends the hose from here.
    getRestPoint() {
      if (isWand) return null;
      let rect = resolveAnchor()?.getBoundingClientRect();
      return hasAnchorRect(rect) ? anchorPoint(rect) : null;
    },
    move(x, y) {
      // A wand the learner holds is not moved by the show.
      if (wandDrag) return;
      if (returningHome) finishHome('interrupted');
      returningHome = false;
      wandHover.active = false;
      wandHover.idleTime = 0;
      if (!position) {
        if (isWand) {
          wandButt = { x: x - wandRestDir.x * rodLength, y: y - wandRestDir.y * rodLength };
          wandVel = { x: 0, y: 0 };
          prevPosition = { x, y };
        } else {
          let rect = resolveAnchor()?.getBoundingClientRect();
          let anchor = hasAnchorRect(rect) ? anchorPoint(rect) : { x, y };
          let initialAngle = Math.atan2(y - anchor.y, mirror * (x - anchor.x)) + Math.PI / 2;
          angle = initialAngle;
          let initial = resolvePresenterHoseGeometry({ anchor, cursor: { x, y }, angle: initialAngle, mirror, sagScale: bendScale });
          for (let name of ['base', 'tip']) Object.assign(bends[name], initial[`${name}Bend`], { vx: 0, vy: 0 });
        }
      }
      position = { x, y };
      wake();
    },
    presentClick(x, y, elapsedMs) {
      clickPosition = { x, y };
      clickElapsed = elapsedMs;
      wake();
    },
    // Close (true) or open (false) the claw; animated in the draw loop.
    setGrip(closed) {
      let next = closed ? 1 : 0;
      if (next === gripTarget) return;
      gripTarget = next;
      wake();
    },
    click(x, y) { clickElapsed = null; clickPosition = { x, y }; clickStarted = win.performance.now(); wake(); },
    // `fast` retracts a hose that is only being put away (a retired arm).
    returnHome(fast = false) {
      if (!position) return Promise.resolve(Object.freeze({ status: 'home' }));
      returnFast = fast === true;
      if (!returningHome) returnSpeed = 0;
      returningHome = Boolean(position);
      let pending = beginHomeReturn();
      wake();
      return pending;
    },
    planHomeReturn(from = position) {
      if (isWand) return Object.freeze({ durationMs: 0, destination: null });
      let rect = resolveAnchor()?.getBoundingClientRect();
      if (!from || !hasAnchorRect(rect)) {
        return Object.freeze({ durationMs: 0, destination: null });
      }
      let destination = { ...anchorPoint(rect), x: anchorPoint(rect).x + outward * 22 };
      let distance = Math.hypot(destination.x - from.x, destination.y - from.y);
      let acceleration = 1.1 / 1000;
      let maximumSpeed = 550 / 1000;
      let accelerationDistance = maximumSpeed ** 2 / (2 * acceleration);
      let durationMs = distance <= accelerationDistance * 2
        ? 2 * Math.sqrt(distance / acceleration)
        : (2 * maximumSpeed / acceleration)
          + ((distance - accelerationDistance * 2) / maximumSpeed);
      return Object.freeze({ durationMs: Math.ceil(durationMs + 350), destination });
    },
    whenHome() {
      return homePromise;
    },
    hide() {
      svg.style.display = 'none'; position = null; prevPosition = null; wandButt = null;
      wandHover = { active: false, perch: null, vel: { x: 0, y: 0 }, idleTime: 0, weight: 0 }; clickPosition = null;
      win.cancelAnimationFrame(frame); frame = 0;
    },
    dispose() {
      finishHome('disposed');
      disposed = true; win.cancelAnimationFrame(frame); observer?.disconnect();
      win.removeEventListener('resize', wake); doc.removeEventListener('scroll', wake, true);
      doc.removeEventListener('visibilitychange', wake); media.removeEventListener?.('change', wake);
      svg.remove();
    },
  };
}
