export default /*css*/ `
sn-async-state {
  position: relative;
  display: block;
  box-sizing: border-box;
  min-width: 0;

  &[hidden] {
    display: none !important;
  }

  &[data-state="loading"],
  &[data-state="empty"],
  &[data-state="failed"] {
    > :not(.sn-async-placeholder, .sn-async-message, .sn-async-status) {
      display: none !important;
    }
  }

  > .sn-async-progress {
    --sn-progress-bar-height: var(--sn-async-state-progress-height, 2px);
    position: absolute;
    inset-block-start: 0;
    inset-inline: 0;
    z-index: 1;
  }

  > .sn-async-notice {
    --sn-banner-margin-block-end: var(--sn-async-state-gap, var(--sn-space-sm));
    flex-wrap: wrap;
  }

  > .sn-async-placeholder {
    display: flex;
    flex-direction: column;
    gap: var(--sn-async-state-gap, var(--sn-space-sm));
    padding: var(--sn-async-state-placeholder-padding, var(--sn-space-md));

    &[hidden] {
      display: none;
    }
  }

  /* The element name outranks the sn-empty-state slot rules whatever order the two style sheets load in. */
  > sn-empty-state.sn-async-message {
    flex-direction: column;

    > * {
      flex-basis: auto;
    }
  }

  .sn-async-detail {
    opacity: 0.8;
    word-break: break-word;
  }

  > .sn-async-status {
    position: absolute;
    width: 1px;
    height: 1px;
    margin: -1px;
    padding: 0;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
    border: 0;
  }
}
`;
