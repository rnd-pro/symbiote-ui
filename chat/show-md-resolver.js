const CANDIDATE_SELECTOR = [
  '[data-show-target]',
  'h1', 'h2', 'h3', 'h4', 'p', 'li', 'blockquote',
  'button', 'a', 'code', '.theorem-box', '.formula-box',
  'section', 'article', 'div[role="region"]', 'span',
].join(', ');

/**
 * @param {string} raw
 * @returns {string}
 */
function normalizeText(raw) {
  return String(raw || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * @param {string} text
 * @returns {string}
 */
function toInitials(text) {
  let cleaned = normalizeText(text);
  if (!cleaned) return '';
  return cleaned
    .split(' ')
    .filter(Boolean)
    .map((word) => word[0])
    .join('');
}

/**
 * @param {Element} el
 * @returns {boolean}
 */
function isVisibleCandidate(el) {
  if (!el || el.hidden || el.hasAttribute?.('hidden')) return false;
  if (el.getAttribute?.('aria-hidden') === 'true') return false;
  return true;
}

/**
 * @param {Document} doc
 * @param {string} sectionQuery
 * @returns {Element}
 */
function findSectionScope(doc, sectionQuery) {
  if (!sectionQuery) return doc.body || doc;
  let needle = normalizeText(sectionQuery);
  let sections = [...(doc.querySelectorAll?.('section, article, main, [data-section]') || [])];
  for (let sec of sections) {
    if (!isVisibleCandidate(sec)) continue;
    let heading = sec.querySelector('h1, h2, h3, h4, [data-section-title]');
    let title = normalizeText(heading?.textContent || sec.getAttribute('aria-label') || '');
    if (title && title.includes(needle)) return sec;
  }
  return doc.body || doc;
}

/**
 * @param {Element} root
 * @param {(el: Element) => number} scorer
 * @returns {{ element: Element | null, ambiguous: boolean, matches: number, reason: string }}
 */
function pickSingleCandidate(root, scorer) {
  let rawEls = [...(root.querySelectorAll?.(CANDIDATE_SELECTOR) || [])];
  let bestScore = 0;
  let winners = [];

  for (let el of rawEls) {
    if (!isVisibleCandidate(el)) continue;
    let score = scorer(el);
    if (score <= 0) continue;
    if (score > bestScore) {
      bestScore = score;
      winners = [el];
    } else if (score === bestScore) {
      winners.push(el);
    }
  }

  let filtered = winners.filter(
    (candidate) => !winners.some((other) => other !== candidate && candidate.contains?.(other)),
  );

  if (filtered.length === 1) {
    return { element: filtered[0], ambiguous: false, matches: 1, reason: 'matched' };
  }
  if (filtered.length > 1) {
    return { element: null, ambiguous: true, matches: filtered.length, reason: 'ambiguous' };
  }
  return { element: null, ambiguous: false, matches: 0, reason: 'not-found' };
}

/**
 * @param {Document} doc
 * @param {string | { exact?: string, from?: string, to?: string, initials?: string, section?: string }} spec
 * @returns {{ element: Element | null, ambiguous: boolean, matches: number, reason: string }}
 */
export function resolveSemanticTarget(doc, spec) {
  if (!doc || !spec) {
    return { element: null, ambiguous: false, matches: 0, reason: 'empty-spec' };
  }

  if (typeof spec === 'string') {
    let trimmed = spec.trim();
    let directMatches = [...(doc.querySelectorAll?.(`[data-show-target="${trimmed}"]`) || [])]
      .filter(isVisibleCandidate);
    if (directMatches.length === 1) {
      return { element: directMatches[0], ambiguous: false, matches: 1, reason: 'data-target' };
    }
    if (directMatches.length > 1) {
      return { element: null, ambiguous: true, matches: directMatches.length, reason: 'ambiguous' };
    }
    return resolveSemanticTarget(doc, { exact: trimmed });
  }

  let scope = findSectionScope(doc, spec.section || '');

  if (spec.exact) {
    let needle = normalizeText(spec.exact);
    if (!needle) return { element: null, ambiguous: false, matches: 0, reason: 'empty-quote' };
    return pickSingleCandidate(scope, (el) => {
      let text = normalizeText(el.textContent || '');
      if (!text) return 0;
      if (text === needle) return 100;
      if (text.includes(needle)) return 50;
      return 0;
    });
  }

  if (spec.from && spec.to) {
    let fromNeedle = normalizeText(spec.from);
    let toNeedle = normalizeText(spec.to);
    return pickSingleCandidate(scope, (el) => {
      let text = normalizeText(el.textContent || '');
      let fromIdx = text.indexOf(fromNeedle);
      let toIdx = text.indexOf(toNeedle);
      if (fromIdx < 0 || toIdx < 0 || toIdx < fromIdx) return 0;
      return 60;
    });
  }

  if (spec.initials) {
    let needle = normalizeText(spec.initials).replace(/\s+/g, '');
    if (!needle) return { element: null, ambiguous: false, matches: 0, reason: 'empty-initials' };
    return pickSingleCandidate(scope, (el) => {
      let abbr = toInitials(el.textContent || '');
      if (!abbr) return 0;
      if (abbr === needle) return 90;
      if (abbr.includes(needle)) return 40;
      return 0;
    });
  }

  return { element: null, ambiguous: false, matches: 0, reason: 'unsupported-spec' };
}

export default resolveSemanticTarget;
