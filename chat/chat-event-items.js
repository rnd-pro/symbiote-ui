// Chat events in a transcript: messages with `role: 'event'` record what happened during a run (observed) or what
// was set for it (configuration). They carry no text of their own; the host describes each one in an `event`
// part (title, summary, status, time, details and links, all host text), and consecutive events fold into one
// collapsed group whose title the host supplies. Every transcript item gets a stable id for keyed rendering
// and the absolute message range it shows, so a host can find the element of a message index.

/**
 * @typedef {object} ChatEventPartMeta
 * @property {'observed'|'config'} [eventClass]
 * @property {string} [icon] material symbol name
 * @property {string} [classLabel] host text naming the class
 * @property {string} [sourceLabel] host text naming the source
 * @property {string} [statusLabel] host text for the status
 * @property {string} [timeText] host-formatted time
 * @property {string} [timeIso] machine-readable time
 * @property {{label: string, value: string}[]} [details]
 * @property {{label: string, kind: string, id: string}[]} [links]
 */

export function isChatEventMessage(msg) {
  return msg?.role === 'event';
}

function textList(value) {
  return Array.isArray(value) ? value : [];
}

/**
 * The event part of an event message: the host's `parts[0]` when it gave one, otherwise the stored fields.
 * @param {object} msg
 * @param {(part: object) => object} normalizePart
 */
export function chatEventPart(msg, normalizePart) {
  let given = Array.isArray(msg?.parts) ? msg.parts.find(part => part?.type === 'event') : null;
  let part = normalizePart(given ?? {
    type: 'event',
    id: msg?.id ?? '',
    title: msg?.title ?? '',
    text: msg?.summary ?? '',
    status: msg?.status ?? '',
    meta: {
      eventClass: msg?.class === 'config' ? 'config' : 'observed',
    },
  });
  let meta = part.meta ?? {};
  return {
    ...part,
    type: 'event',
    id: part.id || String(msg?.id ?? ''),
    meta: {
      ...meta,
      eventClass: meta.eventClass === 'config' ? 'config' : 'observed',
      details: textList(meta.details).filter(entry => entry && entry.label != null && entry.value != null),
      links: textList(meta.links).filter(entry => entry && entry.id && entry.kind && entry.label),
    },
  };
}

/**
 * The id a message's item is keyed by: its own id, its idempotency key, or its absolute position.
 * @param {object} msg
 * @param {number} absoluteIndex
 */
export function chatMessageItemId(msg, absoluteIndex) {
  if (typeof msg?.id === 'string' && msg.id) return msg.id;
  if (typeof msg?.key === 'string' && msg.key) return `key:${msg.key}`;
  return `msg-${absoluteIndex}`;
}

/**
 * Unique ids within one item list: a repeated id gets its absolute position appended.
 */
export function createItemIdRegistry() {
  let used = new Set();
  return (id, absoluteIndex) => {
    let next = used.has(id) ? `${id}@${absoluteIndex}` : id;
    used.add(next);
    return next;
  };
}

/**
 * Items whose ids repeat inside one list get unique ones (a keyed list rejects duplicates). Returns the same
 * array when every id is unique.
 * @param {object[]} items
 */
export function withUniqueItemIds(items = []) {
  let seen = new Set();
  let changed = false;
  let next = items.map((item, index) => {
    let id = item?.id ? String(item.id) : `item-${index}`;
    if (!seen.has(id) && item?.id) {
      seen.add(id);
      return item;
    }
    changed = true;
    let unique = `${id}@${index}`;
    while (seen.has(unique)) unique = `${unique}+`;
    seen.add(unique);
    return {
      ...item,
      id: unique,
    };
  });
  return changed ? next : items;
}
