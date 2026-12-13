// Chat event rows: one compact line per event (icon, class marker, title, summary, status, source, time) with its
// details and links collapsed beneath it, and a collapsed group for consecutive events. Every text comes from
// the host through the event part (chat-event-items.js). Rows remember being opened through `data-open-key`.
import { escapeHtml } from '../../display/markdown-formatter.js';

/**
 * @param {string|undefined} text
 * @param {string} className
 */
function span(text, className) {
  return text ? `<span class="${className}">${escapeHtml(text)}</span>` : '';
}

/**
 * @param {object} meta
 */
function timeHtml(meta) {
  if (!meta.timeText) return '';
  let datetime = meta.timeIso ? ` datetime="${escapeHtml(meta.timeIso)}"` : '';
  return `<time class="event-time"${datetime}>${escapeHtml(meta.timeText)}</time>`;
}

/**
 * @param {object} meta
 */
function bodyHtml(meta) {
  let details = meta.details.map(entry => `<dt>${escapeHtml(String(entry.label))}</dt><dd>${escapeHtml(String(entry.value))}</dd>`).join('');
  let links = meta.links
    .map(link => `<button type="button" class="event-link" data-event-link-kind="${escapeHtml(link.kind)}" data-event-link-id="${escapeHtml(link.id)}">${escapeHtml(link.label)}</button>`)
    .join('');
  return `<div class="event-body">${details ? `<dl class="event-details">${details}</dl>` : ''}${links ? `<div class="event-links">${links}</div>` : ''}</div>`;
}

/**
 * @param {object} part an `event` part
 * @param {(key: string) => boolean} isOpen
 * @returns {string}
 */
export function renderEventRow(part, isOpen) {
  let meta = part.meta;
  let key = `event:${part.id}`;
  let attrs = `class="event-row" data-event-class="${meta.eventClass}"${part.status ? ` data-status="${escapeHtml(part.status)}"` : ''}`;
  let line = `<span class="material-symbols-outlined event-icon" aria-hidden="true">${escapeHtml(meta.icon || 'radio_button_checked')}</span>`
    + span(meta.classLabel, 'event-class')
    + span(part.title, 'event-title')
    + (part.text ? `<span class="event-summary" title="${escapeHtml(part.text)}">${escapeHtml(part.text)}</span>` : '')
    + span(meta.statusLabel, 'event-status')
    + span(meta.sourceLabel, 'event-source')
    + timeHtml(meta);
  if (!meta.details.length && !meta.links.length) return `<div ${attrs}><div class="event-line">${line}</div></div>`;
  let open = isOpen(key) ? ' open' : '';
  return `<details ${attrs} data-open-key="${escapeHtml(key)}"${open}><summary class="event-line">${line}</summary>${bodyHtml(meta)}</details>`;
}

/**
 * Consecutive events: one row, or a collapsed group titled by the host.
 * @param {object[]} parts `event` parts
 * @param {string} title the host's group title
 * @param {(key: string) => boolean} isOpen
 * @returns {string}
 */
export function renderEventItem(parts, title, isOpen) {
  let rows = parts.map(part => renderEventRow(part, isOpen)).join('');
  if (parts.length < 2) return rows;
  let first = parts[0].meta;
  let last = parts.at(-1).meta;
  let range = first.timeText && last.timeText && first.timeText !== last.timeText
    ? `${first.timeText} - ${last.timeText}`
    : first.timeText || last.timeText || '';
  let key = 'event-group';
  let open = isOpen(key) ? ' open' : '';
  return `<details class="event-group" data-open-key="${key}"${open}>`
    + `<summary class="event-group-line"><span class="material-symbols-outlined event-icon" aria-hidden="true">format_list_bulleted</span>`
    + `<span class="event-group-title">${escapeHtml(title)}</span>`
    + (range ? `<span class="event-time">${escapeHtml(range)}</span>` : '')
    + `</summary><div class="event-group-rows">${rows}</div></details>`;
}
