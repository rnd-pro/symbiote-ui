import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseHTML } from 'linkedom';

import { buildChatMessageItems } from '../chat/message-model.js';
import { withUniqueItemIds } from '../chat/chat-event-items.js';
import { renderEventItem } from '../chat/ChatMessageItem/event-row.js';

let { window } = parseHTML('<!doctype html><html><body></body></html>');
class TestCSSStyleSheet {
  replaceSync(text) { this.cssText = text; }
}
Object.assign(globalThis, {
  window,
  document: window.document,
  HTMLElement: window.HTMLElement,
  customElements: window.customElements,
  CustomEvent: window.CustomEvent,
  CSSStyleSheet: TestCSSStyleSheet,
  requestAnimationFrame: (callback) => setTimeout(callback, 0),
});
window.document.adoptedStyleSheets = [];
await import('../chat/ChatTranscript/ChatTranscript.js');

function event(seq, eventClass, extra = {}) {
  return {
    role: 'event',
    id: `event-${seq}`,
    seq,
    key: `task|pool:${seq}`,
    class: eventClass,
    kind: 'model',
    type: 'model_observed',
    summary: `summary ${seq}`,
    ...extra,
  };
}

const CHAT = [
  {
    role: 'user',
    text: 'Question',
  },
  event(1, 'config'),
  event(2, 'observed'),
  event(3, 'observed'),
  {
    role: 'agent',
    text: 'Answer',
  },
  event(4, 'observed'),
  {
    role: 'thinking',
    done: true,
    elapsed: 4,
  },
];

test('consecutive events fold into one item in place, keyed by the first event and covering its range', () => {
  let { items } = buildChatMessageItems(CHAT, {
    startIndex: 40,
    eventGroupTitle: (count, events) => `${count}:${events.map(item => item.class).join(',')}`,
  });
  assert.deepEqual(items.map(item => [
    item.id,
    item.type,
    item.messageIndex,
    item.messageSpan,
    item.parts.length,
    item.eventGroupTitle,
  ]), [
    [
      'msg-40',
      'user',
      40,
      1,
      1,
      '',
    ],
    [
      'event-1',
      'event',
      41,
      3,
      3,
      '3:config,observed,observed',
    ],
    [
      'msg-44',
      'agent',
      44,
      1,
      1,
      '',
    ],
    [
      'event-4',
      'event',
      45,
      1,
      1,
      '',
    ],
  ]);
  assert.deepEqual(items[1].parts.map(part => part.meta.eventClass), [
    'config',
    'observed',
    'observed',
  ]);
  assert.match(items[2].workSummaryHtml, /work-summary/, 'the finished turn summary still joins the answer after an event');
});

test('a host filter hides events without moving the other items, and an old chat without events is unchanged', () => {
  let { items } = buildChatMessageItems(CHAT, {
    eventFilter: msg => msg.class === 'config',
  });
  assert.deepEqual(items.map(item => [
    item.id,
    item.messageIndex,
    item.messageSpan,
  ]), [
    [
      'msg-0',
      0,
      1,
    ],
    [
      'event-1',
      1,
      1,
    ],
    [
      'msg-4',
      4,
      1,
    ],
  ]);
  let old = CHAT.filter(msg => msg.role !== 'event');
  let plain = buildChatMessageItems(old).items;
  assert.deepEqual(plain.map(item => item.type), [
    'user',
    'agent',
  ]);
  assert.ok(plain.every(item => item.eventGroupTitle === ''));
});

test('item ids are unique in a list and keep a message its own key', () => {
  let { items } = buildChatMessageItems([
    {
      role: 'tool',
      key: 'task|tool:a',
      name: 'Bash',
    },
    {
      role: 'tool',
      key: 'task|tool:a',
      name: 'Bash',
    },
  ]);
  assert.deepEqual(items.map(item => item.id), [
    'key:task|tool:a',
    'key:task|tool:a@1',
  ]);
  let merged = withUniqueItemIds([
    {
      id: 'event-1',
    },
    {
      id: 'event-1',
    },
    {
      id: '',
    },
  ]);
  assert.equal(new Set(merged.map(item => item.id)).size, 3);
});

test('an event row shows only host text, separates configuration from observed and escapes every value', () => {
  let part = (id, eventClass, extra = {}) => ({
    type: 'event',
    id,
    title: 'Model <b>',
    text: 'claude-haiku-5-5',
    status: 'differs',
    meta: {
      eventClass,
      classLabel: eventClass === 'config' ? 'Configuration' : 'Observed',
      timeText: '19:40:01',
      details: [
        {
          label: 'Requested',
          value: '<img src=x>',
        },
      ],
      links: [
        {
          label: 'Open chat',
          kind: 'chat',
          id: 'chat-"1',
        },
      ],
      ...extra,
    },
  });
  let single = renderEventItem([part('event-1', 'config')], '', () => false);
  assert.match(single, /<details class="event-row" data-event-class="config" data-status="differs" data-open-key="event:event-1">/);
  assert.doesNotMatch(single, /<b>|<img/);
  assert.match(single, /data-event-link-kind="chat" data-event-link-id="chat-&quot;1"/);
  let group = renderEventItem([
    part('event-1', 'config'),
    part('event-2', 'observed', {
      timeText: '19:40:09',
    }),
  ], '2 events', key => key === 'event-group');
  assert.match(group, /<details class="event-group" data-open-key="event-group" open>/);
  assert.match(group, /19:40:01 - 19:40:09/);
  assert.match(group, /data-event-class="observed"/);
  let bare = renderEventItem([
    {
      type: 'event',
      id: 'event-9',
      title: '',
      text: '',
      status: '',
      meta: {
        eventClass: 'observed',
        details: [],
        links: [],
      },
    },
  ], '', () => true);
  assert.doesNotMatch(bare, /<details/, 'a row without details or links is not expandable');
  let visibleText = bare.replace(/<span class="material-symbols-outlined[^>]*>[a-z_]+<\/span>/g, '').replace(/<[^>]+>/g, '');
  assert.equal(visibleText, '', 'the library adds no words of its own');
});

test('the transcript keeps an item element when items are inserted before it', async () => {
  let transcript = document.createElement('chat-transcript');
  document.body.append(transcript);
  await new Promise(resolve => setTimeout(resolve, 0));
  let first = buildChatMessageItems([
    CHAT[0],
    CHAT[4],
  ]).items;
  transcript.setMessageItems(first.map(item => ({
    ...item,
    id: item.id === 'msg-1' ? 'answer' : item.id,
  })));
  let answer = transcript.querySelector('chat-message-item:last-of-type');
  let { items } = buildChatMessageItems(CHAT.slice(0, 5));
  transcript.setMessageItems(items.map(item => ({
    ...item,
    id: item.id === 'msg-4' ? 'answer' : item.id,
  })));
  let elements = [...transcript.querySelectorAll('chat-message-item')].filter(item => !item.hasAttribute('inert'));
  assert.equal(elements.length, 3);
  assert.equal(elements[2], answer, 'the answer keeps its element');
  assert.equal(transcript.findMessageItem(3), elements[1], 'an event index finds its group');
  assert.equal(transcript.findMessageItem(4), elements[2]);
  transcript.remove();
});

test('a finished answer with parts keeps its run summary and host chips', async () => {
  let transcript = document.createElement('chat-transcript');
  document.body.append(transcript);
  await new Promise(resolve => setTimeout(resolve, 0));
  let { items } = buildChatMessageItems([
    {
      role: 'user',
      text: 'Run it.',
    },
    {
      role: 'agent',
      text: 'Done.',
      parts: [
        {
          type: 'text',
          text: 'Done.',
        },
      ],
    },
    {
      role: 'thinking',
      done: true,
      elapsed: 3,
      meta: {
        chips: [
          {
            text: 'model fixture-large',
            tone: 'warn',
          },
        ],
      },
    },
  ]);
  transcript.setMessageItems(items);
  await new Promise(resolve => setTimeout(resolve, 0));
  let answer = [...transcript.querySelectorAll('chat-message-item')].find(item => item.$.role === 'agent');
  assert.ok(answer.querySelector('.work-summary'), 'the run summary renders after the parts');
  assert.equal(answer.querySelector('.meta-chip.meta-warn')?.textContent, 'model fixture-large');
  transcript.remove();
});
