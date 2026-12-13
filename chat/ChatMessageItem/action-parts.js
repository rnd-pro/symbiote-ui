// Interactive chat parts: a confirmation pill and a group of action buttons. Their clicks are handled by
// ChatMessageItem through the data attributes rendered here.
import { escapeHtml } from '../../display/markdown-formatter.js';
import { translate } from '../../locale/index.js';

export function renderConfirmPart(part) {
  let title = part.title || part.name || translate('chat.message.confirmTitle');
  let id = part.id || '';
  let text = part.text || translate('chat.message.confirmText');
  let confirmLabel = part.meta?.confirmLabel || translate('chat.message.confirm');
  let cancelLabel = part.meta?.cancelLabel || translate('chat.message.cancel');
  let resolved = part.resolved || (part.status === 'confirmed' || part.status === 'cancelled' ? part.status : '');
  let isConfirmed = resolved === 'confirm' || resolved === 'confirmed';
  let isCancelled = resolved === 'cancel' || resolved === 'cancelled';
  let isResolved = isConfirmed || isCancelled;
  let resolvedAttr = isResolved ? ` data-resolved="${escapeHtml(isConfirmed ? 'confirm' : 'cancel')}"` : '';
  let icon = isConfirmed ? 'check_circle' : isCancelled ? 'cancel' : 'help';
  let disabledAttr = isResolved ? ' disabled' : '';
  let confirmActive = isConfirmed ? ' is-chosen' : '';
  let cancelActive = isCancelled ? ' is-chosen' : '';
  return `<div class="confirm-pill${isResolved ? ' resolved' : ''}" data-confirm-id="${escapeHtml(id)}"${resolvedAttr}>
    <span class="material-symbols-outlined confirm-pill-icon">${icon}</span>
    <div class="confirm-pill-info">
      <span class="confirm-pill-title">${escapeHtml(title)}</span>
      ${text ? `<span class="confirm-pill-text">${escapeHtml(text)}</span>` : ''}
    </div>
    <div class="confirm-pill-actions">
      <button class="sn-btn confirm-pill-btn confirm-btn confirm${confirmActive}" type="button" data-confirm-action="confirm" data-id="${escapeHtml(id)}"${disabledAttr}>${escapeHtml(confirmLabel)}</button>
      <button class="sn-btn confirm-pill-btn confirm-btn cancel${cancelActive}" type="button" data-confirm-action="cancel" data-id="${escapeHtml(id)}"${disabledAttr}>${escapeHtml(cancelLabel)}</button>
    </div>
  </div>`;
}

export function renderActionsPart(part) {
  let id = part.id || '';
  let actions = Array.isArray(part.actions) ? part.actions : [];
  let actionState = part.meta?.actionState === 'historical' ? 'historical' : 'current';
  let buttons = actions.map((action) => {
    let iconHtml = action.icon
      ? `<span class="material-symbols-outlined">${escapeHtml(action.icon)}</span>`
      : '';
    return `<button class="sn-btn action-btn-group" type="button" data-action-id="${escapeHtml(action.id)}" data-variant="${escapeHtml(action.variant || '')}">${iconHtml}${escapeHtml(action.label)}</button>`;
  }).join('');
  return `<div class="actions-card" data-actions-id="${escapeHtml(id)}" data-action-state="${actionState}">
    <div class="actions-group">${buttons}</div>
  </div>`;
}
