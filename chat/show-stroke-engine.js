const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * @param {Array<{ x: number, y: number, width?: number }>} points
 * @returns {{ d: string, length: number, avgWidth: number }}
 */
export function buildStrokeRibbonPath(points) {
  if (!Array.isArray(points) || points.length < 2) {
    return { d: '', length: 0, avgWidth: 0 };
  }

  let parts = [];
  let length = 0;
  let widthSum = 0;

  for (let i = 0; i < points.length; i++) {
    let pt = points[i];
    let cmd = i === 0 ? 'M' : 'L';
    parts.push(`${cmd} ${Number(pt.x).toFixed(1)} ${Number(pt.y).toFixed(1)}`);
    widthSum += Number.isFinite(pt.width) ? pt.width : 3;
    if (i > 0) {
      let prev = points[i - 1];
      length += Math.hypot(pt.x - prev.x, pt.y - prev.y);
    }
  }

  return {
    d: parts.join(' '),
    length,
    avgWidth: widthSum / points.length,
  };
}

/**
 * @param {number} x1
 * @param {number} y1
 * @param {number} x2
 * @param {number} y2
 * @param {{ steps?: number, width?: number, taper?: boolean }} [options]
 * @returns {Array<{ x: number, y: number, width: number }>}
 */
export function sampleLineStroke(
  x1,
  y1,
  x2,
  y2,
  { steps = 16, width = 3, taper = true } = {},
) {
  let count = Math.max(2, Math.round(steps));
  let pts = [];

  for (let i = 0; i <= count; i++) {
    let t = i / count;
    let factor = taper ? 0.7 + 0.3 * Math.sin(t * Math.PI) : 1;
    pts.push({
      x: x1 + (x2 - x1) * t,
      y: y1 + (y2 - y1) * t,
      width: Number((width * factor).toFixed(2)),
    });
  }

  return pts;
}

/**
 * @param {number} cx
 * @param {number} cy
 * @param {number} radius
 * @param {number} startRad
 * @param {number} endRad
 * @param {{ steps?: number, width?: number }} [options]
 * @returns {Array<{ x: number, y: number, width: number }>}
 */
export function sampleArcStroke(
  cx,
  cy,
  radius,
  startRad,
  endRad,
  { steps = 20, width = 3 } = {},
) {
  let count = Math.max(2, Math.round(steps));
  let pts = [];

  for (let i = 0; i <= count; i++) {
    let t = i / count;
    let angle = startRad + (endRad - startRad) * t;
    pts.push({
      x: cx + Math.cos(angle) * radius,
      y: cy + Math.sin(angle) * radius,
      width,
    });
  }

  return pts;
}

/**
 * Normalize either unified `{ strokes, coordinateSpace }` assets or E-ASSET-01
 * `{ coordinate_space, paths: [{ points: [[x, y], ...] }] }` assets into target box coordinates.
 *
 * @param {Record<string, any>} asset
 * @param {{ x?: number, y?: number, width?: number, height?: number, strokeWidth?: number }} [targetBox]
 * @returns {Array<Array<{ x: number, y: number, width: number }>>}
 */
export function normalizeStrokeAsset(
  asset,
  { x = 0, y = 0, width = 560, height = 310, strokeWidth = 3.2 } = {},
) {
  if (!asset || typeof asset !== 'object') return [];
  let space = asset.coordinate_space || asset.coordinateSpace || [width, height];
  let srcW = Math.max(1, Number(space[0]) || width);
  let srcH = Math.max(1, Number(space[1]) || height);
  let scale = Math.min(width / srcW, height / srcH);
  let offsetX = x + (width - srcW * scale) / 2;
  let offsetY = y + (height - srcH * scale) / 2;

  let rawStrokes = Array.isArray(asset.strokes)
    ? asset.strokes
    : Array.isArray(asset.paths)
      ? asset.paths.map((entry) => entry.points || [])
      : [];

  return rawStrokes
    .map((stroke) => stroke
      .map((pt) => {
        if (Array.isArray(pt)) {
          return {
            x: Number((offsetX + pt[0] * scale).toFixed(1)),
            y: Number((offsetY + pt[1] * scale).toFixed(1)),
            width: Number.isFinite(pt[2]) ? pt[2] : strokeWidth,
          };
        }
        return {
          x: Number((offsetX + Number(pt.x) * scale).toFixed(1)),
          y: Number((offsetY + Number(pt.y) * scale).toFixed(1)),
          width: Number.isFinite(pt.width) ? pt.width : strokeWidth,
        };
      })
      .filter((pt) => Number.isFinite(pt.x) && Number.isFinite(pt.y)))
    .filter((stroke) => stroke.length >= 2);
}

/**
 * @param {SVGSVGElement} svgHost
 * @returns {{
 *   playStrokes: (
 *     strokes: Array<Array<{ x: number, y: number, width?: number }>>,
 *     options?: {
 *       durationMs?: number,
 *       color?: string,
 *       dashed?: boolean,
 *       onPenDown?: (pt: { x: number, y: number }) => void,
 *       onPenMove?: (pt: { x: number, y: number }) => void,
 *       onPenUp?: () => void,
 *     }
 *   ) => Promise<{ completed: boolean, count: number }>,
 *   clear: () => void,
 * }}
 */
export function createStrokeEngine(svgHost) {
  let layer = svgHost?.querySelector?.('.showmd-stroke-layer') || null;
  let rafId = 0;
  let runToken = 0;

  let ensureLayer = () => {
    if (layer && layer.parentNode === svgHost) return layer;
    let doc = svgHost.ownerDocument;
    layer = doc.createElementNS(SVG_NS, 'g');
    layer.setAttribute('class', 'showmd-stroke-layer');
    layer.setAttribute('aria-hidden', 'true');
    svgHost.appendChild(layer);
    return layer;
  };

  let cancelLoop = () => {
    if (rafId && typeof globalThis.cancelAnimationFrame === 'function') {
      globalThis.cancelAnimationFrame(rafId);
    }
    rafId = 0;
  };

  let clear = () => {
    runToken += 1;
    cancelLoop();
    if (layer) layer.textContent = '';
  };

  let prefersReducedMotion = () => (
    typeof globalThis.matchMedia === 'function'
    && globalThis.matchMedia('(prefers-reduced-motion: reduce)').matches
  );

  let animateSingle = (pathEl, ribbon, points, durationMs, hooks, token) => {
    let { onPenDown, onPenMove, onPenUp } = hooks;
    let totalLen = Math.max(1, ribbon.length);
    if (points.length && typeof onPenDown === 'function') {
      onPenDown({ x: points[0].x, y: points[0].y });
    }
    if (prefersReducedMotion() || typeof globalThis.requestAnimationFrame !== 'function') {
      pathEl.style.strokeDasharray = '';
      pathEl.style.strokeDashoffset = '0';
      if (typeof onPenMove === 'function' && points.length) {
        let last = points[points.length - 1];
        onPenMove({ x: last.x, y: last.y });
      }
      if (typeof onPenUp === 'function') onPenUp();
      return Promise.resolve(true);
    }

    pathEl.style.strokeDasharray = `${totalLen} ${totalLen}`;
    pathEl.style.strokeDashoffset = String(totalLen);

    return new Promise((resolve) => {
      let startedAt = globalThis.performance.now();

      let tick = (now) => {
        if (token !== runToken) {
          if (typeof onPenUp === 'function') onPenUp();
          resolve(false);
          return;
        }
        let progress = Math.max(0, Math.min(1, (now - startedAt) / Math.max(40, durationMs)));
        let eased = 1 - Math.pow(1 - progress, 2);
        pathEl.style.strokeDashoffset = String(totalLen * (1 - eased));

        if (typeof onPenMove === 'function' && points.length) {
          let idx = Math.max(
            0,
            Math.min(
              points.length - 1,
              Math.floor(eased * (points.length - 1)),
            ),
          );
          onPenMove({ x: points[idx].x, y: points[idx].y });
        }

        if (progress >= 1) {
          pathEl.style.strokeDasharray = '';
          pathEl.style.strokeDashoffset = '0';
          if (typeof onPenUp === 'function') onPenUp();
          resolve(true);
          return;
        }
        rafId = globalThis.requestAnimationFrame(tick);
      };

      rafId = globalThis.requestAnimationFrame(tick);
    });
  };

  let playStrokes = async (
    strokes,
    {
      durationMs = 650,
      color = '#ff6237',
      dashed = false,
      onPenDown = null,
      onPenMove = null,
      onPenUp = null,
    } = {},
  ) => {
    clear();
    if (!svgHost || !Array.isArray(strokes) || !strokes.length) {
      return { completed: true, count: 0 };
    }

    let token = runToken;
    let hostLayer = ensureLayer();
    let doc = svgHost.ownerDocument;
    let perStrokeMs = Math.max(80, Math.round(durationMs / strokes.length));
    let drawnCount = 0;

    for (let pts of strokes) {
      if (token !== runToken) {
        return { completed: false, count: drawnCount };
      }
      let ribbon = buildStrokeRibbonPath(pts);
      if (!ribbon.d) continue;

      let pathEl = doc.createElementNS(SVG_NS, 'path');
      pathEl.setAttribute('d', ribbon.d);
      pathEl.setAttribute('fill', 'none');
      pathEl.setAttribute('stroke', color);
      pathEl.setAttribute('stroke-width', String(ribbon.avgWidth.toFixed(2)));
      pathEl.setAttribute('stroke-linecap', 'round');
      pathEl.setAttribute('stroke-linejoin', 'round');
      if (dashed) pathEl.setAttribute('stroke-dasharray', '7 5');
      hostLayer.appendChild(pathEl);

      let ok = await animateSingle(
        pathEl,
        ribbon,
        pts,
        perStrokeMs,
        { onPenDown, onPenMove, onPenUp },
        token,
      );
      if (!ok || token !== runToken) {
        return { completed: false, count: drawnCount };
      }
      if (dashed) pathEl.setAttribute('stroke-dasharray', '7 5');
      drawnCount += 1;
    }

    return { completed: true, count: drawnCount };
  };

  return {
    playStrokes,
    clear,
  };
}

export default createStrokeEngine;
