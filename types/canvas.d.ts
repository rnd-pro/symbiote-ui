/**
 * Shared type definitions for canvas/ — the graph canvas rendering/layout subsystem.
 *
 * Referenced from .js files via JSDoc import types, e.g.:
 *   /** @type {import('../types/canvas.js').CanvasPoint} *\/
 * (adjust the relative path to types/canvas.js per file depth — the .js extension
 * is used in the specifier even though only canvas.d.ts exists on disk; this is
 * how TS module resolution locates .d.ts files for JSDoc `import()` types).
 */

/** A 2D point/vector. */
export interface CanvasPoint {
  x: number;
  y: number;
}

/** A 2D size. */
export interface CanvasSize {
  width: number;
  height: number;
}

/** An axis-aligned rectangle in canvas/world space. */
export interface CanvasRect extends CanvasPoint, CanvasSize {}

/**
 * A `core/Node.js` `Node` instance as actually used by the canvas subsystem:
 * canvas code dynamically hangs grouping/hierarchy fields off of graph nodes
 * that `core/Node.js` itself does not declare (parentId, children, isGroup, group).
 * Defined here (rather than in core/) because these fields are canvas-only
 * conventions, not part of the core graph model's contract.
 */
export interface CanvasGroupableNode {
  parentId?: string | null;
  group?: string | null;
  isGroup?: boolean;
  children?: string[];
}

/**
 * A node's rendered DOM view element. Canvas rendering code (ConnectionRenderer,
 * CanvasViewport, NodeViewManager, FrameManager, ViewportActions, ...) dynamically
 * hangs positioning/measurement caches directly off the node's `HTMLElement`
 * rather than tracking them in a side map, so `HTMLElement` alone under-describes
 * what these elements actually carry at runtime.
 */
export interface CanvasNodeViewElement extends HTMLElement {
  /** World-space position of the node (top-left corner). */
  _position?: CanvasPoint;
  /** Cached offsetWidth, used when the element is display:none/virtualized. */
  _cachedW?: number;
  /** Cached offsetHeight, used when the element is display:none/virtualized. */
  _cachedH?: number;
  /** The graph node data this view renders. */
  _nodeData?: (import('../core/Node.js').Node & CanvasGroupableNode) | undefined;
  /** Per-port socket-offset cache, keyed by `${portKey}:${side}[:angleBucket]`. */
  _slotCache?: Map<string, CanvasPoint & { angle?: number }>;
  /** Socket coordinates already claimed on this node, to avoid overlap when spacing dynamic edge points. */
  _usedCoords?: CanvasPoint[];
}

/**
 * A `shapes/NodeShape.js` `NodeShape` instance as actually used by connection
 * routing code: SVG-preset shapes expose additional geometry helpers
 * (`pathData`, `getEdgePoint`, `getSidePosition`) that the abstract `NodeShape`
 * base class does not declare. Defined here (rather than in shapes/) because
 * that subsystem is outside canvas/'s ownership for this typing pass.
 */
export type CanvasNodeShapeExt = import('../shapes/NodeShape.js').NodeShape & {
  /** SVG path `d` data, present on SVG-preset shapes. */
  pathData?: string;
  /** Point on the shape outline in the direction of `angle` (radians), with the outward normal angle (degrees). */
  getEdgePoint?: (angle: number, size: CanvasSize) => CanvasPoint & { angle?: number };
  /** Point along a named side ('top'|'right'|'bottom'|'left') at `ratio` (0-1), with outward normal angle (degrees). */
  getSidePosition?: (side: string, ratio: number, size: CanvasSize) => CanvasPoint & { angle?: number };
};

/**
 * A `core/Connection.js` `Connection` instance as actually used by canvas
 * rendering code: canvas dynamically hangs a text-label and free-form
 * metadata bag off connections beyond what core/Connection.js declares.
 */
export interface CanvasConnectionExt {
  label?: string;
  metadata?: Record<string, any>;
}
