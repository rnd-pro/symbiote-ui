/**
 * Semantic zoom for node-canvas labels.
 *
 * With the `label-min-px` host attribute, node labels keep at least that on-screen size:
 * below the zoom where the label would shrink under it, the label is scaled up by
 * `--sn-node-label-zoom-scale` and limited to the node width, and the host gets
 * `data-label-scaled` so CSS can hide secondary node detail. Hover, focus and selection
 * reveal the full label. Without the attribute nothing changes.
 *
 * @module symbiote-ui/canvas/ReadableLabels
 */

export const LABEL_MIN_PX_ATTRIBUTE = 'label-min-px';
const MAX_LABEL_ZOOM_SCALE = 3;

/**
 * @param {object} options
 * @param {number} options.zoom - canvas zoom
 * @param {number} options.labelPx - unscaled label font size in CSS px
 * @param {number} options.minPx - smallest on-screen label size in CSS px
 * @param {number} [options.maxScale]
 * @returns {number} the label scale, 1 when the label is already readable
 */
export function resolveLabelZoomScale({ zoom, labelPx, minPx, maxScale = MAX_LABEL_ZOOM_SCALE }) {
  if (!(zoom > 0) || !(labelPx > 0) || !(minPx > 0)) return 1;
  let scale = minPx / (labelPx * zoom);
  if (scale <= 1) return 1;
  return Math.round(Math.min(scale, maxScale) * 1000) / 1000;
}

export class ReadableLabels {
  /** @type {HTMLElement & {$: object, sub: Function}} */
  #canvas;

  /** @type {number} */
  #labelPx = 0;

  /** @type {number} */
  #scale = 1;

  /** @param {HTMLElement & {$: object, sub: Function}} canvas */
  constructor(canvas) {
    this.#canvas = canvas;
  }

  get scale() {
    return this.#scale;
  }

  /** Forgets the measured label size, for example after the editor or theme changes. */
  reset() {
    this.#labelPx = 0;
    this.update();
  }

  update(zoom = this.#canvas.$?.zoom) {
    let minPx = Number.parseFloat(this.#canvas.getAttribute(LABEL_MIN_PX_ATTRIBUTE));
    let scale = Number.isFinite(minPx) ? resolveLabelZoomScale({
      zoom,
      labelPx: this.#readLabelPx(),
      minPx,
    }) : 1;
    if (scale === this.#scale) return;
    this.#scale = scale;
    if (scale > 1) {
      this.#canvas.style.setProperty('--sn-node-label-zoom-scale', String(scale));
    } else {
      this.#canvas.style.removeProperty('--sn-node-label-zoom-scale');
    }
    this.#canvas.toggleAttribute('data-label-scaled', scale > 1);
  }

  #readLabelPx() {
    if (this.#labelPx > 0) return this.#labelPx;
    let label = this.#canvas.querySelector('graph-node .sn-node-label');
    let size = label ? Number.parseFloat(globalThis.getComputedStyle?.(label)?.fontSize) : 0;
    if (size > 0) this.#labelPx = size;
    return size;
  }
}
