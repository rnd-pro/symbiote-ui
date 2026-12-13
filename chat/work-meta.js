// The run summary chips of a finished agent turn ("Worked for ..."): mode, exit code, session, tool count,
// tokens, cost, errors and host-described chips.
import { escapeHtml, formatElapsed } from '../display/markdown-formatter.js';
import { translate } from '../locale/index.js';

export function buildSessionMetaHtml(text) {
  if (!text) return '';
  let chips = [];
  let modeMatch = text.match(/- Mode:\s*(.+)/i);
  if (modeMatch) {
    let mode = modeMatch[1].trim();
    let iconName = mode === 'yolo' ? 'bolt' : mode === 'plan' ? 'lock' : 'settings';
    chips.push(`<span class="meta-chip"><span class="material-symbols-outlined meta-chip-icon">${iconName}</span> ${escapeHtml(mode)}</span>`);
  }
  let exitMatch = text.match(/- Exit code:\s*(\d+)/i);
  if (exitMatch) {
    let code = parseInt(exitMatch[1]);
    let cls = code === 0 ? 'meta-ok' : 'meta-err';
    chips.push(`<span class="meta-chip ${cls}">${escapeHtml(translate('chat.meta.exit', { code }))}</span>`);
  }
  let sidMatch = text.match(/- Session ID:\s*`([^`]+)`/i);
  if (sidMatch) {
    chips.push(`<span class="meta-chip meta-sid" title="${escapeHtml(sidMatch[1])}">${escapeHtml(sidMatch[1].substring(0, 12))}...</span>`);
  }
  let tokensMatch = text.match(/- Tokens:\s*(\d+)/i);
  if (tokensMatch) {
    chips.push(`<span class="meta-chip meta-info" title="${escapeHtml(translate('chat.meta.tokens'))}">${tokensMatch[1]} tks</span>`);
  }
  let costMatch = text.match(/- Cost:\s*\$?([\d.]+)/i);
  if (costMatch) {
    chips.push(`<span class="meta-chip meta-info" title="${escapeHtml(translate('chat.meta.cost'))}">$${costMatch[1]}</span>`);
  }
  return chips.join('');
}

const META_CHIP_TONES = new Set([
  'ok',
  'err',
  'info',
  'warn',
]);

export function buildWorkMetaHtml(meta) {
  if (!meta) return '';
  let items = [];
  if (meta.mode) {
    let iconName = meta.mode === 'yolo' ? 'bolt' : 'settings';
    items.push(`<span class="meta-chip"><span class="material-symbols-outlined meta-chip-icon">${iconName}</span> ${escapeHtml(meta.mode)}</span>`);
  }
  if (meta.exitCode != null) {
    let cls = meta.exitCode === 0 ? 'meta-ok' : 'meta-err';
    items.push(`<span class="meta-chip ${cls}">${escapeHtml(translate('chat.meta.exit', { code: meta.exitCode }))}</span>`);
  }
  if (meta.sessionId) {
    items.push(`<span class="meta-chip meta-sid" title="${escapeHtml(meta.sessionId)}">${escapeHtml(meta.sessionId.substring(0, 16))}...</span>`);
  }
  if (meta.tools) {
    let key = meta.tools > 1 ? 'chat.meta.toolCalls' : 'chat.meta.toolCall';
    items.push(`<span class="meta-chip">${escapeHtml(translate(key, { count: meta.tools }))}</span>`);
  }
  if (meta.tokens != null) items.push(`<span class="meta-chip meta-info">${meta.tokens} tks</span>`);
  if (meta.cost != null) items.push(`<span class="meta-chip meta-info">$${meta.cost.toFixed(4)}</span>`);
  if (meta.errors) items.push(`<span class="meta-chip meta-err">${escapeHtml(meta.errors)}</span>`);
  // Host-described chips (text and title come from the host), for facts the library has no label for.
  for (let chip of Array.isArray(meta.chips) ? meta.chips : []) {
    if (!chip?.text) continue;
    let tone = META_CHIP_TONES.has(chip.tone) ? ` meta-${chip.tone}` : '';
    let title = chip.title ? ` title="${escapeHtml(chip.title)}"` : '';
    items.push(`<span class="meta-chip${tone}"${title}>${escapeHtml(chip.text)}</span>`);
  }
  return items.join('');
}

export function buildWorkSummaryHtml(msg, copyText) {
  let metaHtml = buildWorkMetaHtml(msg?.meta);
  let bodyHtml = metaHtml ? `<div class="work-body">${metaHtml}</div>` : '';
  let copyBtn = copyText
    ? `<button class="work-copy-btn" type="button" title="${escapeHtml(translate('chat.message.copyResponse'))}" data-copy-text="${escapeHtml(copyText)}"><span class="material-symbols-outlined">content_copy</span></button>`
    : '';
  let elapsed = formatElapsed(msg?.elapsed || 0);
  return `<div class="work-summary-wrap"><details class="work-summary"><summary><span class="material-symbols-outlined work-summary-icon">check_circle</span>${escapeHtml(translate('chat.message.workedFor', { elapsed }))}${copyBtn}</summary>${bodyHtml}</details></div>`;
}
