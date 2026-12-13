// Chat event rows (event-row.js): quieter than messages and tool cards. Observed events carry a solid accent
// rule, configuration a dashed neutral one, so the two read apart without their labels.
export default `
.message.event {
  flex-direction: column;
  width: 100%;
  min-width: 0;
  font-size: var(--sn-chat-small-size, 11px);
  color: var(--sn-sys-on-surface-dim);

  .event-row {
    min-width: 0;
    border-inline-start: 2px solid color-mix(in oklch, var(--sn-sys-accent) 70%, transparent);
    border-radius: 0 var(--sn-radius-sm) var(--sn-radius-sm) 0;
    background: color-mix(in oklch, var(--sn-sys-accent) 6%, transparent);

    &[data-event-class="config"] {
      border-inline-start-style: dashed;
      border-inline-start-color: var(--sn-sys-outline-strong, var(--sn-sys-outline));
      background: transparent;

      .event-title {
        font-style: italic;
      }
    }

    &[data-status="error"],
    &[data-status="failed"],
    &[data-status="refused"],
    &[data-status="stopped"] {
      border-inline-start-color: var(--sn-sys-danger);

      .event-status {
        color: var(--sn-sys-danger);
        background: var(--sn-status-error-bg);
      }
    }

    &[data-status="differs"],
    &[data-status="fallback"],
    &[data-status="flagged"],
    &[data-status="waiting"],
    &[data-status="rejected"],
    &[data-status="warning"] {
      .event-status {
        color: var(--sn-sys-warning);
        background: var(--sn-status-warning-bg);
      }
    }

    & + .event-row {
      margin-block-start: var(--sn-step-1);
    }
  }

  .event-line,
  .event-group-line {
    display: flex;
    align-items: center;
    gap: var(--sn-step-2);
    min-width: 0;
    padding: var(--sn-step-1) var(--sn-step-3);
    white-space: nowrap;
    list-style: none;

    &::-webkit-details-marker {
      display: none;
    }
  }

  summary.event-line,
  .event-group-line {
    cursor: pointer;
    user-select: none;

    &::after {
      content: '>';
      flex: 0 0 auto;
      font-size: var(--sn-chat-tool-label-size, 10px);
      transition: transform var(--sn-transition-fast) var(--sn-transition-easing);
    }
  }

  details[open] > summary::after {
    transform: rotate(90deg);
  }

  .event-icon {
    flex: 0 0 auto;
    font-size: var(--sn-chat-meta-icon-size, 14px);
  }

  .event-class,
  .event-status {
    flex: 0 0 auto;
    padding: 0 var(--sn-step-2);
    border-radius: var(--sn-radius-sm);
    font-size: var(--sn-chat-tool-label-size, 10px);
    background: color-mix(in oklch, var(--sn-sys-on-surface-dim) 10%, transparent);
  }

  .event-title,
  .event-group-title {
    flex: 0 0 auto;
    font-weight: 600;
    color: var(--sn-sys-on-surface);
  }

  .event-summary {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .event-source {
    flex: 0 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .event-time {
    flex: 0 0 auto;
    margin-inline-start: auto;
    font-family: var(--sn-font-mono, monospace);
    font-variant-numeric: tabular-nums;
  }

  .event-body {
    padding: var(--sn-step-1) var(--sn-step-3) var(--sn-step-2) var(--sn-step-8);
  }

  .event-details {
    display: grid;
    grid-template-columns: minmax(0, max-content) minmax(0, 1fr);
    gap: var(--sn-step-1) var(--sn-step-4);
    margin: 0;

    dt {
      color: var(--sn-sys-on-surface-dim);
    }

    dd {
      margin: 0;
      color: var(--sn-sys-on-surface);
      overflow-wrap: anywhere;
    }
  }

  .event-links {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sn-step-2);
    margin-block-start: var(--sn-step-2);
  }

  .event-link {
    font: inherit;
    padding: var(--sn-step-1) var(--sn-step-3);
    border: 1px solid var(--sn-sys-outline);
    border-radius: var(--sn-radius-sm);
    background: transparent;
    color: var(--sn-sys-accent);
    cursor: pointer;

    &:hover,
    &:focus-visible {
      background: color-mix(in oklch, var(--sn-sys-accent) var(--sn-sys-state-hover-mix), transparent);
    }
  }

  .event-group {
    min-width: 0;
    border-radius: var(--sn-radius-md);
    background: color-mix(in oklch, var(--sn-sys-on-surface-dim) 5%, transparent);

    &[open] {
      padding-block-end: var(--sn-step-2);
    }
  }

  .event-group-rows {
    display: flex;
    flex-direction: column;
    padding-inline: var(--sn-step-2);
  }
}

.meta-chip.meta-warn {
  color: var(--sn-sys-warning);
  background: var(--sn-status-warning-bg);
}
`;
