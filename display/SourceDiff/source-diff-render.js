// Table markup of the basic diff view. All text comes from the caller's labels.

export function escapeHtml(text) {
  if (text == null) return '';
  return String(text)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function escapeAttr(value) {
  return escapeHtml(value).replaceAll('`', '&#96;');
}

function renderDiagnostics(line) {
  let diagnostics = Array.isArray(line?.diagnostics) ? line.diagnostics : [];
  if (diagnostics.length === 0) return '';
  let severity = diagnostics.some((item) => item.severity === 'error') ? 'error'
    : diagnostics.some((item) => item.severity === 'warning') ? 'warning'
      : diagnostics.some((item) => item.severity === 'hint') ? 'hint'
        : 'info';
  let title = diagnostics
    .map((item) => item.message || item.code || item.severity)
    .filter(Boolean)
    .join('\n');
  return `<span class="sn-source-diff-diagnostic" data-severity="${escapeAttr(severity)}" title="${escapeAttr(title)}">${diagnostics.length}</span>`;
}

export function getAlignedPairs(lines) {
  let pairs = [];
  let leftAccum = [];
  let rightAccum = [];

  let flush = () => {
    let max = Math.max(leftAccum.length, rightAccum.length);
    for (let i = 0; i < max; i++) {
      pairs.push({
        left: leftAccum[i] || null,
        right: rightAccum[i] || null,
      });
    }
    leftAccum = [];
    rightAccum = [];
  };

  for (let line of lines) {
    if (line.type === 'deletion') {
      leftAccum.push(line);
    } else if (line.type === 'addition') {
      rightAccum.push(line);
    } else {
      flush();
      pairs.push({
        left: line,
        right: line,
      });
    }
  }
  flush();
  return pairs;
}

/**
 * @param {object} options
 * @param {any} options.diff normalized diff data
 * @param {'unified' | 'side-by-side'} options.layout
 * @param {boolean} options.reviewActions accept, reject and request-change controls
 * @param {boolean} options.commentable comment controls
 * @param {(key: string, params?: object) => string} options.text
 */
export function renderDiffTable({ diff, layout, reviewActions, commentable, text }) {
  let sideBySide = layout === 'side-by-side';
  let columns = sideBySide ? 4 : 3;

  let commentButton = (line, side) => {
    if (!commentable || !line) return '';
    let label = text('sourceDiff.commentLine', {
      line,
      side: text(side === 'original' ? 'sourceDiff.sideOriginal' : 'sourceDiff.sideModified'),
    });
    return `<button type="button" class="sn-source-diff-comment-btn" tabindex="-1" data-line="${escapeAttr(line)}" data-side="${escapeAttr(side)}" aria-label="${escapeAttr(label)}" title="${escapeAttr(label)}">+</button>`;
  };

  let hunkControls = (hunkIdx) => {
    let buttons = [];
    if (commentable) {
      let label = text('sourceDiff.commentHunk');
      buttons.push(`<button type="button" class="sn-source-diff-hunk-btn" data-action="comment" data-hunk-index="${hunkIdx}" aria-label="${escapeAttr(label)}" title="${escapeAttr(label)}"><span class="material-symbols-outlined" aria-hidden="true">add_comment</span></button>`);
    }
    if (reviewActions) {
      for (let [action, icon, key] of [
        [
          'accept',
          'check',
          'sourceDiff.acceptHunk',
        ],
        [
          'reject',
          'close',
          'sourceDiff.rejectHunk',
        ],
        [
          'request-change',
          'rate_review',
          'sourceDiff.requestHunkChanges',
        ],
      ]) {
        let label = text(key);
        buttons.push(`<button type="button" class="sn-source-diff-hunk-btn" data-action="${action}" data-hunk-index="${hunkIdx}" aria-label="${escapeAttr(label)}" title="${escapeAttr(label)}"><span class="material-symbols-outlined" aria-hidden="true">${icon}</span></button>`);
      }
    }
    return buttons.length ? `<span class="sn-source-diff-hunk-actions">${buttons.join('')}</span>` : '';
  };

  let html = [
    `<table class="sn-source-diff-table${sideBySide ? ' sn-source-diff-side-by-side' : ''}">`,
    sideBySide
      ? '<colgroup><col class="sn-source-diff-gutter-col"><col><col class="sn-source-diff-gutter-col"><col></colgroup>'
      : '<colgroup><col class="sn-source-diff-gutter-col"><col class="sn-source-diff-gutter-col"><col></colgroup>',
  ];

  (diff.hunks || []).forEach((hunk, hunkIdx) => {
    html.push(`<tbody class="sn-source-diff-hunk" data-hunk-index="${hunkIdx}">`);
    html.push(`<tr class="sn-source-diff-hunk-header"><td colspan="${columns}">`);
    html.push(`<span class="sn-source-diff-hunk-title">${escapeHtml(hunk.header)}</span>`);
    html.push(hunkControls(hunkIdx));
    html.push('</td></tr>');

    if (!sideBySide) {
      for (let line of hunk.lines || []) {
        let typeClass = line.type === 'addition' ? ' sn-source-diff-line-add' : line.type === 'deletion' ? ' sn-source-diff-line-delete' : '';
        let prefix = line.type === 'addition' ? '+' : line.type === 'deletion' ? '-' : ' ';
        let side = line.type === 'deletion' ? 'original' : 'modified';
        let commentLine = side === 'original' ? line.originalLineNumber : line.modifiedLineNumber;
        html.push(`<tr class="sn-source-diff-row${typeClass}">`);
        html.push(`<td class="sn-source-diff-gutter">${escapeHtml(line.originalLineNumber ?? '')}</td>`);
        html.push(`<td class="sn-source-diff-gutter">${escapeHtml(line.modifiedLineNumber ?? '')}${renderDiagnostics(line)}${commentButton(commentLine, side)}</td>`);
        html.push(`<td class="sn-source-diff-code"><span>${prefix}</span> ${escapeHtml(line.content)}</td>`);
        html.push('</tr>');
      }
    } else {
      for (let { left, right } of getAlignedPairs(hunk.lines || [])) {
        let leftClass = left ? (left.type === 'deletion' ? ' sn-source-diff-line-delete' : '') : ' sn-source-diff-empty-cell';
        let rightClass = right ? (right.type === 'addition' ? ' sn-source-diff-line-add' : '') : ' sn-source-diff-empty-cell';
        html.push('<tr class="sn-source-diff-row">');
        html.push(`<td class="sn-source-diff-gutter${leftClass}">${escapeHtml(left?.originalLineNumber ?? '')}${renderDiagnostics(left)}${commentButton(left?.originalLineNumber, 'original')}</td>`);
        html.push(`<td class="sn-source-diff-code${leftClass}">${left ? escapeHtml(left.content) : ''}</td>`);
        html.push(`<td class="sn-source-diff-gutter${rightClass}">${escapeHtml(right?.modifiedLineNumber ?? '')}${renderDiagnostics(right)}${commentButton(right?.modifiedLineNumber, 'modified')}</td>`);
        html.push(`<td class="sn-source-diff-code${rightClass}">${right ? escapeHtml(right.content) : ''}</td>`);
        html.push('</tr>');
      }
    }
    html.push('</tbody>');
  });

  html.push('</table>');
  return html.join('');
}
