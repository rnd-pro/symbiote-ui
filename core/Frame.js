/**
 * Frame — visual grouping rectangle for nodes
 *
 * Pure data class (like Node). Stores position, size, color, label.
 * Frame does not own nodes — containment is determined by spatial overlap.
 *
 * @module symbiote-ui/core/Frame
 */

import { uid } from './Socket.js';

export class Frame {
  /**
   * @param {string} label - Display label
   * @param {object} [options]
   * @param {string} [options.id] - Custom ID (default: auto-generated)
   * @param {string} [options.color='#4a9eff'] - Border/header color
   * @param {number} [options.x=0] - X position
   * @param {number} [options.y=0] - Y position
   * @param {number} [options.width=400] - Width
   * @param {number} [options.height=300] - Height
   */
  constructor(label, options = {}) {
    /** @type {string} */
    this.id = options.id || uid();
    /** @type {string} */
    this.label = label;
    /** @type {string} */
    this.color = options.color || '#4a9eff';
    /** @type {number} */
    this.x = options.x || 0;
    /** @type {number} */
    this.y = options.y || 0;
    /** @type {number} */
    this.width = options.width || 400;
    /** @type {number} */
    this.height = options.height || 300;
    /**
     * Node-id membership list, populated ad-hoc by Mermaid subgraph
     * parsing/serialization (see GraphMermaid.js). Not set by default.
     * @type {string[]|undefined}
     */
    this._nodeIds = undefined;
  }
}

export { Frame as default };
