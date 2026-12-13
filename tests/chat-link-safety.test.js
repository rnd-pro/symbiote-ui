import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseHTML } from 'linkedom';

import { sanitizeLinkUrl } from '../display/markdown-formatter.js';
import { normalizeChatMessagePart } from '../chat/message-model.js';
import { renderMarkdown } from '../display/highlight.js';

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
});
window.document.adoptedStyleSheets = [];
let { ChatMessageItem } = await import('../chat/ChatMessageItem/ChatMessageItem.js');

const REJECTED = [
  'javascript:alert(1)',
  'JavaScript:alert(1)',
  ' java\tscript:alert(1)',
  'data:text/html;base64,PHNjcmlwdD4=',
  'vbscript:msgbox(1)',
];
const ALLOWED = [
  'https://example.test/reference',
  'http://example.test/page',
  'mailto:team@example.test',
  '/docs/guide',
  'docs/guide',
  '#section',
];

function render(parts) {
  return ChatMessageItem.prototype._renderParts.call({
    $: {
      parts,
      isStreaming: false,
    },
  });
}

test('one link allow-list: http, https, mailto and relative URLs pass, other schemes are dropped', () => {
  for (let url of REJECTED) assert.equal(sanitizeLinkUrl(url), '', url);
  for (let url of ALLOWED) assert.equal(sanitizeLinkUrl(url), url, url);
  assert.equal(sanitizeLinkUrl('data:image/png;base64,AAAA', { allowDataImage: true }), 'data:image/png;base64,AAAA');
  assert.doesNotMatch(renderMarkdown('[x](javascript:void)'), /href=/, 'the markdown formatter keeps using it');
  assert.match(renderMarkdown('[x](https://example.test)'), /href="https:\/\/example\.test" target="_blank" rel="noopener noreferrer"/);
});

test('chat source, footnote and attachment parts never link a rejected scheme', () => {
  for (let url of REJECTED) {
    for (let type of ['source', 'footnote', 'attachment']) {
      let part = normalizeChatMessagePart({
        type,
        title: 'Reference',
        text: 'Reference',
        url,
      });
      assert.equal(part.url, '', `${type} ${url}`);
      let html = render([{
        ...part,
        url,
      }]);
      assert.doesNotMatch(html, /href=/, `${type} rendered from an unnormalized part: ${url}`);
    }
  }
});

test('chat source, footnote and attachment links keep allowed URLs and open without an opener', () => {
  for (let url of ALLOWED) {
    for (let type of ['source', 'footnote', 'attachment']) {
      let html = render([normalizeChatMessagePart({
        type,
        title: 'Reference',
        text: 'Reference',
        url,
      })]);
      assert.match(html, /<a href="[^"]+" class="md-link" target="_blank" rel="noopener noreferrer">/, `${type} ${url}`);
    }
  }
});

test('a status part keeps its url as a link id', () => {
  assert.equal(normalizeChatMessagePart({
    type: 'status',
    url: 'card:fixture-1',
  }).url, 'card:fixture-1');
});
