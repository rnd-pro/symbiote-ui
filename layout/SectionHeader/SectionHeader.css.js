export default /*css*/ `
sn-section-header {
  display: flex;
  align-items: center;
  gap: var(--sn-header-section-gap);
  box-sizing: border-box;
  min-width: 0;
  color: var(--sn-sys-on-surface);
  font-family: var(--sn-font);

  &[hidden],
  & [hidden] {
    display: none !important;
  }

  & .sn-section-icon {
    flex: 0 0 auto;
    color: var(--sn-sys-on-surface-dim);
    font-size: var(--sn-header-section-icon-size);
    line-height: 1;
  }

  & .sn-section-heading {
    display: flex;
    flex: 1 1 auto;
    align-items: center;
    gap: var(--sn-header-section-gap);
    min-width: 0;
  }

  & .sn-section-title,
  & .sn-section-description {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  & .sn-section-title {
    flex: 0 1 auto;
    color: var(--sn-header-section-title-color);
    font-size: var(--sn-header-section-title-size);
    font-weight: var(--sn-header-section-title-weight);
    text-transform: var(--sn-header-section-title-transform);
  }

  & .sn-section-description {
    flex: 1 1 0;
    color: var(--sn-sys-on-surface-dim);
    font-size: var(--sn-header-section-title-size);
  }

  & .sn-section-actions {
    display: flex;
    flex: 0 0 auto;
    align-items: center;
    gap: var(--sn-header-section-gap);

    &:empty {
      display: none;
    }
  }

  /* A pane header takes the pane block size whatever it holds, so adjacent pane headers stay aligned. */
  &[level="pane"] {
    gap: var(--sn-header-pane-gap);
    flex-shrink: 0;
    block-size: var(--sn-header-pane-min-height);
    padding: var(--sn-header-pane-padding);
    border-block-end: 1px solid var(--sn-sys-outline);
    background: var(--sn-header-pane-bg);

    & .sn-section-icon {
      font-size: var(--sn-header-pane-icon-size);
    }

    & .sn-section-title {
      color: var(--sn-sys-on-surface);
      font-size: var(--sn-header-pane-title-size);
      font-weight: var(--sn-header-pane-title-weight);
      text-transform: var(--sn-header-pane-title-transform);
    }
  }
}
`;
