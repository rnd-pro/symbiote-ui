import { formatElapsed, sanitizeLinkUrl } from '../display/markdown-formatter.js';
import { buildWorkMetaHtml, buildWorkSummaryHtml } from './work-meta.js';
import {
  chatEventPart,
  chatMessageItemId,
  createItemIdRegistry,
  isChatEventMessage,
} from './chat-event-items.js';

export { buildSessionMetaHtml, buildWorkMetaHtml, buildWorkSummaryHtml } from './work-meta.js';

// Parts whose url becomes a link: only allow-listed schemes reach them (sanitizeLinkUrl). A status part's url
// is a link id for its host, not an address.
const LINK_PART_TYPES = new Set([
  'source',
  'footnote',
  'attachment',
]);

export function findPreviousAgentText(messages, fromIndex) {
  for (let i = fromIndex - 1; i >= 0; i--) {
    let msg = messages[i];
    if (normalizeChatMessageRole(msg?.role) === 'agent' && typeof msg.text === 'string' && msg.text.trim()) return msg.text;
    if (msg?.role === 'user') break;
  }
  return '';
}

export function normalizeChatMessageRole(role = '') {
  return role === 'assistant' ? 'agent' : role;
}

function compactText(value, maxLength = 96) {
  let text = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (!text) return '';
  return text.length > maxLength ? `${text.slice(0, maxLength - 3)}...` : text;
}

export function summarizeToolInput(input) {
  if (input == null) return '';
  if (typeof input === 'string') return compactText(input);
  if (typeof input !== 'object') return compactText(input);
  for (let key of ['command', 'description', 'prompt', 'question', 'path', 'file', 'name']) {
    if (typeof input[key] === 'string' && input[key].trim()) return compactText(input[key]);
  }
  return compactText(JSON.stringify(input));
}


export const MESSAGE_PART_KINDS = {
  TEXT: 'text',
  TEXT_DELTA: 'text_delta',
  STREAM_DELTA: 'stream_delta',
  REASONING: 'reasoning',
  STATUS: 'status',
  TOOL_CALL: 'tool_call',
  TOOL_RESULT: 'tool_result',
  SOURCE: 'source',
  FOOTNOTE: 'footnote',
  ATTACHMENT: 'attachment',
  ARTIFACT: 'artifact',
  APPROVAL: 'approval',
  ACTION: 'action',
  ACTIONS: 'actions',
  EMBED: 'embed',
  CONFIRM: 'confirm',
  RETRY: 'retry',
  CANCEL: 'cancel',
  ERROR: 'error',
  CANCELLED: 'cancelled',
  EVENT: 'event',
};

const TOOL_RESULT_ENVELOPE_KIND = 'tool-result/v1';

function isToolResultEnvelope(value) {
  return Boolean(value)
    && typeof value === 'object'
    && !Array.isArray(value)
    && value._kind === TOOL_RESULT_ENVELOPE_KIND;
}

function normalizeEnvelopeWarnings(warnings) {
  if (warnings == null) return [];
  let list = Array.isArray(warnings) ? warnings : [warnings];
  let result = [];
  for (let entry of list) {
    if (entry == null) continue;
    result.push(typeof entry === 'string' ? entry : String(entry));
  }
  return result;
}

function normalizeDisplayPayload(display) {
  if (!display || typeof display !== 'object') return null;
  let next = {};
  if (typeof display.text === 'string') next.text = display.text;
  if (typeof display.metaHtml === 'string') next.metaHtml = display.metaHtml;
  if (typeof display.componentTag === 'string') next.componentTag = display.componentTag;
  if (display.props && typeof display.props === 'object') next.props = display.props;
  return next;
}

function normalizeMessageActions(actions) {
  if (!Array.isArray(actions)) return [];
  let result = [];
  for (let entry of actions) {
    if (!entry || typeof entry !== 'object') continue;
    let id = entry.id != null ? String(entry.id) : '';
    let label = entry.label ?? entry.title ?? entry.text ?? '';
    label = label != null ? String(label) : '';
    if (!id || !label) continue;
    result.push({
      id,
      label,
      icon: entry.icon != null ? String(entry.icon) : '',
      variant: entry.variant != null ? String(entry.variant) : '',
    });
  }
  return result;
}

export function normalizeChatMessagePart(part) {
  if (!part || typeof part !== 'object') {
    return {
      type: 'text',
      text: typeof part === 'string' ? part : String(part ?? ''),
      name: '',
      id: '',
      args: null,
      result: null,
      summary: '',
      warnings: [],
      status: '',
      resolved: '',
      title: '',
      url: '',
      mimeType: '',
      meta: {},
      display: null,
      llmContent: '',
      payload: null,
      action: '',
      actions: [],
      key: '',
    };
  }

  let type = part.type ?? part.kind ?? 'text';
  if (type === 'stream_delta') {
    type = 'text_delta';
  }

  let args = part.args ?? part.arguments ?? part.input ?? null;
  if (type === 'tool_call' && typeof args === 'string') {
    try {
      args = JSON.parse(args);
    } catch {}
  }

  let result = part.result ?? part.output ?? null;
  let summary = '';
  let warnings = [];
  if (type === 'tool_result' && isToolResultEnvelope(result)) {
    summary = typeof result.summary === 'string' ? result.summary : '';
    warnings = normalizeEnvelopeWarnings(result.warnings);
    result = result.data ?? null;
  }

  return {
    type,
    text: part.text ?? part.content ?? part.value ?? '',
    name: part.name ?? '',
    id: part.id ?? part.toolCallId ?? part.tool_call_id ?? '',
    args,
    result,
    summary,
    warnings,
    status: part.status ?? '',
    resolved: part.resolved ?? '',
    title: part.title ?? part.label ?? '',
    url: LINK_PART_TYPES.has(type) ? sanitizeLinkUrl(part.url ?? part.href ?? '') : part.url ?? part.href ?? '',
    mimeType: part.mimeType ?? part.mime ?? part.contentType ?? '',
    meta: part.meta && typeof part.meta === 'object' ? part.meta : {},
    display: normalizeDisplayPayload(part.display),
    llmContent: typeof part.llmContent === 'string' ? part.llmContent : '',
    payload: part.payload ?? null,
    action: part.action ?? '',
    actions: type === 'actions' ? normalizeMessageActions(part.actions) : [],
    key: type === 'embed' ? String(part.key ?? part.slot ?? '') : '',
  };
}

export function partTranscriptText(part) {
  if (!part || typeof part !== 'object') return typeof part === 'string' ? part : '';
  if (typeof part.llmContent === 'string' && part.llmContent) return part.llmContent;
  if (typeof part.text === 'string' && part.text) return part.text;
  if (part.display && typeof part.display.text === 'string') return part.display.text;
  return '';
}

export function serializeTranscript(messages = [], options = {}) {
  let separator = typeof options.separator === 'string' ? options.separator : '\n\n';
  let source = Array.isArray(messages) ? messages : [];
  let lines = [];
  for (let msg of source) {
    if (typeof msg?.llmContent === 'string' && msg.llmContent) {
      lines.push(msg.llmContent);
      continue;
    }
    let parts = Array.isArray(msg?.parts) ? msg.parts : null;
    if (parts) {
      let partText = parts.map(partTranscriptText).filter(Boolean).join(separator);
      if (partText) {
        lines.push(partText);
        continue;
      }
    }
    let text = msg?.text ?? msg?.content ?? '';
    if (text !== '' && text != null) lines.push(String(text));
  }
  return lines.join(separator);
}

export function toChatMessageItem(msg, options = {}) {
  let role = normalizeChatMessageRole(msg?.role ?? msg?.type);
  let parts = [];
  if (isChatEventMessage(msg)) {
    parts = [chatEventPart(msg, normalizeChatMessagePart)];
  } else if (Array.isArray(msg?.parts)) {
    parts = msg.parts.map(normalizeChatMessagePart);
  } else {
    if (role === 'tool') {
      if (msg?.name || msg?.input != null) {
        parts.push({
          type: 'tool_call',
          name: msg.name || 'tool',
          args: msg.input,
          id: msg.id || '',
          text: '',
          result: null,
          summary: '',
          warnings: [],
          status: '',
          resolved: '',
          title: '',
          url: '',
          mimeType: '',
          meta: {},
          display: null,
          llmContent: '',
          payload: null,
          action: '',
        });
      }
      if (msg?.result != null) {
        parts.push(normalizeChatMessagePart({
          type: 'tool_result',
          name: msg.name || 'tool',
          result: msg.result,
          id: msg.id || '',
        }));
      }
    } else if (role === 'thinking') {
      parts.push({
        type: 'reasoning',
        text: msg?.text || msg?.content || '',
        status: msg?.status || '',
        resolved: '',
        name: '',
        id: '',
        args: null,
        result: null,
        summary: '',
        warnings: [],
        title: '',
        url: '',
        mimeType: '',
        meta: {},
        display: null,
        llmContent: '',
        payload: null,
        action: '',
      });
    } else if (role === 'board') {
      let cardItems = Array.isArray(msg?.cardItems) ? msg.cardItems : [];
      for (let card of cardItems) {
        parts.push({
          type: 'status',
          id: card.id || '',
          title: card.title || '',
          status: card.status || '',
          resolved: '',
          text: card.statusText || '',
          name: '',
          args: null,
          result: null,
          summary: '',
          warnings: [],
          url: '',
          mimeType: '',
          meta: {},
          display: null,
          llmContent: '',
          payload: null,
          action: '',
        });
      }
    } else {
      let textVal = msg?.text ?? msg?.content ?? '';
      if (textVal !== '' || options.isLatestStreaming) {
        parts.push({
          type: options.isLatestStreaming ? 'text_delta' : 'text',
          text: textVal,
          name: '',
          id: '',
          args: null,
          result: null,
          summary: '',
          warnings: [],
          status: '',
          resolved: '',
          title: '',
          url: '',
          mimeType: '',
          meta: {},
          display: null,
          llmContent: '',
          payload: null,
          action: '',
        });
      }
    }
  }

  return {
    id: options.id ?? '',
    messageIndex: Number.isFinite(options.messageIndex) ? options.messageIndex : -1,
    messageSpan: 1,
    eventGroupTitle: '',
    type: isChatEventMessage(msg) ? 'event' : normalizeChatMessageRole(msg?.type ?? role),
    role,
    text: msg?.text ?? msg?.content ?? '',
    isStreaming: Boolean(options.isLatestStreaming),
    isLatestTool: Boolean(options.isLatestTool),
    name: msg?.name ?? '',
    input: msg?.input ?? null,
    result: msg?.result ?? null,
    done: Boolean(msg?.done),
    elapsedText: formatElapsed(msg?.elapsed || 0),
    status: msg?.status || '',
    icon: msg?.icon ?? '',
    metaHtml: buildWorkMetaHtml(msg?.meta),
    cardItems: Array.isArray(msg?.cardItems) ? msg.cardItems : [],
    workSummaryHtml: '',
    copyText: '',
    parts,
  };
}

/**
 * Transcript items of a message list. Consecutive chat events fold into one item (a collapsed group when there
 * are two or more); a host filter hides events without changing positions.
 *
 * @param {object[]} [messages]
 * @param {object} [options]
 * @param {boolean} [options.hasActiveStream]
 * @param {number} [options.startIndex] absolute index of `messages[0]` in the full history
 * @param {(msg: object) => boolean} [options.eventFilter] keeps an event message when it returns true
 * @param {(count: number, events: object[]) => string} [options.eventGroupTitle] host text of a group
 */
export function buildChatMessageItems(messages = [], options = {}) {
  let source = Array.isArray(messages) ? messages : [];
  let hasActiveStream = Boolean(options.hasActiveStream);
  let startIndex = Number.isFinite(options.startIndex) ? options.startIndex : 0;
  let eventFilter = typeof options.eventFilter === 'function' ? options.eventFilter : null;
  let takeId = createItemIdRegistry();
  let items = [];
  let streamingBoards = [];
  let lastAgentItem = null;
  let lastStreamingIndex = -1;
  let lastToolIndex = -1;
  let eventItem = null;
  let groups = new Map();

  for (let i = 0; i < source.length; i++) {
    let msg = source[i];
    if (msg?.streaming) lastStreamingIndex = i;
    if (normalizeChatMessageRole(msg?.role) === 'tool') lastToolIndex = i;
  }

  for (let i = 0; i < source.length; i++) {
    let msg = source[i];
    let role = normalizeChatMessageRole(msg?.role);
    let absoluteIndex = startIndex + i;
    let isLatestStreaming = hasActiveStream && i === lastStreamingIndex && Boolean(msg?.streaming);

    if (isChatEventMessage(msg)) {
      if (eventFilter && !eventFilter(msg)) continue;
      if (eventItem) {
        eventItem.parts.push(chatEventPart(msg, normalizeChatMessagePart));
        eventItem.messageSpan = absoluteIndex - eventItem.messageIndex + 1;
        groups.get(eventItem).push(msg);
        continue;
      }
      eventItem = toChatMessageItem(msg, {
        id: takeId(chatMessageItemId(msg, absoluteIndex), absoluteIndex),
        messageIndex: absoluteIndex,
      });
      groups.set(eventItem, [msg]);
      items.push(eventItem);
      continue;
    }

    if (role === 'thinking' && msg.done) {
      let copyText = findPreviousAgentText(source, i);
      if (lastAgentItem) {
        lastAgentItem.workSummaryHtml = buildWorkSummaryHtml(msg, copyText);
        continue;
      }
    }

    let item = toChatMessageItem(msg, {
      isLatestStreaming,
      isLatestTool: i === lastToolIndex,
      id: takeId(chatMessageItemId(msg, absoluteIndex), absoluteIndex),
      messageIndex: absoluteIndex,
    });
    if (role === 'thinking' && msg.done) {
      item.copyText = findPreviousAgentText(source, i);
    }
    items.push(item);
    eventItem = null;

    if (role === 'agent') lastAgentItem = item;
    if (role === 'board' && item.isStreaming && item.cardItems?.length) {
      streamingBoards.push(item.cardItems.map((card) => card.id).filter(Boolean));
    }
  }

  for (let [item, events] of groups) {
    if (events.length < 2) continue;
    item.eventGroupTitle = typeof options.eventGroupTitle === 'function'
      ? String(options.eventGroupTitle(events.length, events) ?? '')
      : String(events.length);
  }

  return { items, streamingBoards };
}
