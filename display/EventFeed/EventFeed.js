import Symbiote from '@symbiotejs/symbiote';
import { itemizeProcessor as keyedItemize } from '@symbiotejs/symbiote/core/itemizeProcessor-keyed.js';
import { itemizeProcessor as positionalItemize } from '@symbiotejs/symbiote/core/itemizeProcessor.js';
import '../EmptyState/EmptyState.js';
import './EventFeedItem.js';
import template from './EventFeed.tpl.js';
import css from './EventFeed.css.js';
import { translate } from '../../locale/index.js';

function normalizeEvents(events) {
  return Array.isArray(events) ? events.filter((event) => event && typeof event === 'object') : [];
}

export class EventFeed extends Symbiote {
  // Items are keyed by their event, so a new event at the top renders only itself instead of shifting every item.
  constructor() {
    super();
    this.templateProcessors.delete(positionalItemize);
    this.templateProcessors = new Set([
      keyedItemize,
      ...this.templateProcessors,
    ]);
  }

  init$ = {
    eventsList: [],
    eventCount: '0',
    hasEvents: false,
    emptyText: translate('eventFeed.empty'),
    title: translate('eventFeed.title'),
    showHeader: true,
  };

  #events = [];
  #maxItems = 100;

  setEvents(events = [], options = {}) {
    this.#maxItems = Number.isFinite(options.maxItems) ? Math.max(1, options.maxItems) : this.#maxItems;
    this.#events = normalizeEvents(events).slice(0, this.#maxItems);
    this.#render();
  }

  addEvent(event, options = {}) {
    this.#maxItems = Number.isFinite(options.maxItems) ? Math.max(1, options.maxItems) : this.#maxItems;
    this.#events.unshift(event);
    this.#events = normalizeEvents(this.#events).slice(0, this.#maxItems);
    this.#render();
  }

  clearEvents() {
    this.#events = [];
    this.#render();
  }

  getEvents() {
    return [...this.#events];
  }

  #render() {
    let count = this.#events.length;
    let occurrences = new Map();
    this.set$({
      eventCount: String(count),
      hasEvents: count > 0,
      eventsList: this.#events.map((event) => {
        let eventData = JSON.stringify(event);
        let occurrence = occurrences.get(eventData) || 0;
        occurrences.set(eventData, occurrence + 1);
        return {
          _KEY_: occurrence ? `${eventData}\u0000${occurrence}` : eventData,
          eventData,
        };
      }),
    });
    this.toggleAttribute('empty', count === 0);
  }
}

EventFeed.template = template;
EventFeed.rootStyles = css;
EventFeed.reg('sn-event-feed');

export default EventFeed;
