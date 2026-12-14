/**
 * Node-safe resource tree, source document and persistence contracts
 * re-exported from the engine, without its render and audio catalogs.
 */

export {
  buildResourceTreeFromEntries,
  normalizeResourceTree,
  normalizeResourceTreeItem,
} from 'symbiote-engine/contracts/resource-tree.js';
export {
  createSourceDocument,
  normalizeSourceDocument,
} from 'symbiote-engine/contracts/source-document.js';
export {
  createMemoryPersistenceAdapter,
  createPersistenceAdapter,
} from 'symbiote-engine/contracts/persistence-adapter.js';
