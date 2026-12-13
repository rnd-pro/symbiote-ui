import { buildSemanticGroups } from './project-graph-metadata.js';

export function buildFlatGroups(dirFiles, fileMap, projectGraphMetadata = null) {
  let semanticGroups = buildSemanticGroups(fileMap, projectGraphMetadata);
  let groups = { ...semanticGroups };
  let assignedNodeIds = new Set(Object.values(semanticGroups).flat());

  if (!dirFiles) return groups;

  for (let [dir, files] of dirFiles.entries()) {
    let nodeIds = [];
    for (let file of files) {
      let nodeId = fileMap.get(file);
      if (nodeId && !assignedNodeIds.has(nodeId)) nodeIds.push(nodeId);
    }
    if (nodeIds.length > 0) groups[dir] = nodeIds;
  }
  return groups;
}

export function prepareGraphBuild({
  cache,
  skeleton,
  isStructured,
  projectGraphMetadata,
  getOrBuildGraphFn,
  getDrillableFilesFn,
  buildStructuredGraphFn,
  buildFileGraphFn,
}) {
  let { graph, cached } = getOrBuildGraphFn({
    cache,
    skeleton,
    isStructured,
    buildStructuredGraphFn,
    buildFileGraphFn,
  });
  let { dirFiles, fileMap, symbolMap } = graph;

  return {
    graph,
    cached,
    groups: isStructured ? {} : buildFlatGroups(dirFiles, fileMap, projectGraphMetadata),
    drillableFiles: getDrillableFilesFn(symbolMap),
  };
}

/**
 * Graph stats as `[value, label]` pairs. Project totals (files, functions, classes) come
 * first; `visibleNodeCount` and the edge counts describe the current view. Labels come
 * from `labels` and fall back to the stat keys.
 * @param {object} options
 * @param {{functions?: number, classes?: number}} [options.skeletonStats]
 * @param {number} options.fileCount
 * @param {number} [options.visibleNodeCount]
 * @param {number} options.edgeCount
 * @param {number} [options.viaCount]
 * @param {Partial<Record<'files'|'fn'|'cls'|'visible'|'edges'|'vias', string>>} [options.labels]
 * @returns {Array<[number, string]>}
 */
export function buildGraphStatItems({
  skeletonStats = {},
  fileCount,
  visibleNodeCount,
  edgeCount,
  viaCount,
  labels = {},
}) {
  let label = (key) => labels[key] ?? key;
  let items = [
    [fileCount, label('files')],
    [skeletonStats.functions || 0, label('fn')],
    [skeletonStats.classes || 0, label('cls')],
  ];

  if (Number.isFinite(visibleNodeCount)) {
    items.push([visibleNodeCount, label('visible')]);
  }
  items.push([edgeCount, label('edges')]);

  if (viaCount > 0) {
    items.push([viaCount, label('vias')]);
  }

  return items;
}
