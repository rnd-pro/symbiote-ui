/**
 * Picks the nodes to keep in view when a node is focused: the node itself and its
 * nearest connected neighbours, so the selection shows with its dependencies instead
 * of alone at a fixed zoom.
 *
 * @module symbiote-ui/canvas/NeighborhoodFocus
 */

export const DEFAULT_NEIGHBORHOOD_LIMIT = 6;

/**
 * @param {object} options
 * @param {string} options.nodeId
 * @param {Array<{from: string, to: string}>} options.connections
 * @param {Record<string, [number, number]>} options.positions
 * @param {number} [options.limit] - most neighbours to include
 * @returns {string[]} the node id first, then neighbours by distance
 */
export function pickFocusNeighborhood({
  nodeId,
  connections,
  positions,
  limit = DEFAULT_NEIGHBORHOOD_LIMIT,
}) {
  let neighbors = new Set();
  for (const conn of connections) {
    if (conn.from === nodeId && conn.to !== nodeId) neighbors.add(conn.to);
    if (conn.to === nodeId && conn.from !== nodeId) neighbors.add(conn.from);
  }
  let origin = positions[nodeId];
  let placed = [...neighbors].filter((id) => positions[id]);
  if (origin) {
    placed.sort((a, b) => distance(origin, positions[a]) - distance(origin, positions[b]));
  }
  return [
    nodeId,
    ...placed.slice(0, Math.max(0, limit)),
  ];
}

/**
 * @param {[number, number]} a
 * @param {[number, number]} b
 */
function distance(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}
