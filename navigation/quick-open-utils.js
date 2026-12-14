export function normalizeQuickOpenItems(items = []) {
  return items
    .map((item) => {
      if (typeof item === 'string') {
        return {
          id: item,
          label: item.split('/').pop() || item,
          path: item.includes('/') ? item.substring(0, item.lastIndexOf('/')) : '',
          value: item,
        };
      }

      let value = item.value || item.file || item.path || item.id || item.label || '';
      let label = item.label || item.name || String(value).split('/').pop() || String(value);
      let path = item.path || '';
      if (!path && typeof value === 'string' && value.includes('/')) {
        path = value.substring(0, value.lastIndexOf('/'));
      }

      return {
        ...item,
        id: item.id || value || label,
        label,
        path,
        value,
      };
    })
    .filter((item) => item.value || item.label);
}

export function fuzzyScore(query, candidate) {
  if (!query) return 0;
  if (candidate.includes(query)) {
    return 100 + (query.length / candidate.length) * 50;
  }

  let queryIdx = 0;
  let streak = 0;
  let score = 0;

  for (let i = 0; i < candidate.length && queryIdx < query.length; i++) {
    if (candidate[i] === query[queryIdx]) {
      queryIdx++;
      score += 10 + streak;
      streak += 5;

      if (i === 0 || candidate[i - 1] === '/' || candidate[i - 1] === '-' || candidate[i - 1] === '.') {
        score += 15;
      }
    } else {
      streak = 0;
    }
  }

  return queryIdx === query.length ? score : 0;
}

const RANK_TIER = 1000;
const WORD_START = /[/\\._\-\s]/;

/**
 * Ranks an item for a query, best first: the name equals the query, the name starts with it, the name contains it
 * (at a word start first), the full path contains it, then scattered matches in the name and in the path.
 * @param {string} query lower-case query
 * @param {{ label: string, path: string, value: any }} item normalized item
 * @returns {number} 0 for no match
 */
export function rankQuickOpenItem(query, item) {
  if (!query) return 0;
  let label = String(item.label || '').toLowerCase();
  let full = [item.path, item.label].filter(Boolean).join('/').toLowerCase();
  let shortness = (text) => Math.max(0, 999 - text.length);
  if (label === query) return 6 * RANK_TIER;
  if (label.startsWith(query)) return 5 * RANK_TIER + shortness(label);
  let index = label.indexOf(query);
  if (index > 0) {
    let atWordStart = WORD_START.test(label[index - 1]);
    return (atWordStart ? 4 : 3) * RANK_TIER + shortness(label);
  }
  if (full.includes(query)) return 2 * RANK_TIER + shortness(full);
  let labelScore = fuzzyScore(query, label);
  if (labelScore > 0) return RANK_TIER + Math.min(labelScore, RANK_TIER - 1);
  return Math.min(fuzzyScore(query, full), RANK_TIER - 1);
}

export function searchQuickOpenItems(items = [], query = '', limit = 15) {
  let normalizedQuery = query.toLowerCase().trim();
  let normalizedItems = normalizeQuickOpenItems(items);

  if (!normalizedQuery) {
    return normalizedItems.slice(0, limit).map((item) => ({ item, score: 0 }));
  }

  let results = [];
  for (let item of normalizedItems) {
    let score = rankQuickOpenItem(normalizedQuery, item);
    if (score > 0) results.push({ item, score });
  }

  results.sort((a, b) => b.score - a.score);
  return results.slice(0, limit);
}

export function collectQuickOpenFilesFromSkeleton(skeleton = {}) {
  let files = new Set();

  for (let file of Object.keys(skeleton.X || {})) {
    files.add(file);
  }

  for (let node of Object.values(skeleton.n || {})) {
    if (node.f) files.add(node.f);
  }

  for (let [dir, entries] of Object.entries(skeleton.f || {})) {
    for (let file of entries) {
      files.add(dir === './' ? file : `${dir}${file}`);
    }
  }

  for (let [dir, entries] of Object.entries(skeleton.a || {})) {
    for (let file of entries) {
      files.add(dir === './' ? file : `${dir}${file}`);
    }
  }

  return [...files].sort();
}
