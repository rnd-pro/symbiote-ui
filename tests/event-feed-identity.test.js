import { acquireCurrentTestFileLock } from './test-lock.js';
await acquireCurrentTestFileLock(import.meta.url);

import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  installDom,
  settle,
  teardownDom,
} from './helpers/node-canvas-dom.js';

installDom();

let { EventFeedItem } = await import('../display/EventFeed/EventFeedItem.js');
await import('../display/EventFeed/EventFeed.js');

let toolEvent = (n) => ({
  type: 'tool_call',
  tool: `tool_${n}`,
  ts: 1000 + n,
  args: {
    n,
  },
});

test('a new event at the top of the feed renders only that event', async () => {
  let updates = [];
  let setEvent = EventFeedItem.prototype.setEvent;
  EventFeedItem.prototype.setEvent = function (event) {
    updates.push(event?.tool);
    return setEvent.call(this, event);
  };
  try {
    let feed = document.createElement('sn-event-feed');
    document.body.appendChild(feed);
    await settle();
    let events = [3, 2, 1].map(toolEvent);
    feed.setEvents(events);
    await settle();
    let first = feed.querySelector('sn-event-feed-item');

    updates = [];
    feed.setEvents([toolEvent(4), ...events]);
    await settle();

    assert.deepEqual(updates, ['tool_4'], 'only the new event is rendered');
    assert.equal(feed.querySelectorAll('sn-event-feed-item').length, 4);
    assert.equal(feed.querySelectorAll('sn-event-feed-item')[1], first, 'the former first event keeps its element');

    updates = [];
    feed.setEvents([toolEvent(4), toolEvent(4), ...events]);
    await settle();
    assert.deepEqual(updates, ['tool_4'], 'a repeated event gets its own element');
    assert.equal(feed.querySelectorAll('sn-event-feed-item').length, 5);
  } finally {
    EventFeedItem.prototype.setEvent = setEvent;
    teardownDom();
  }
});
