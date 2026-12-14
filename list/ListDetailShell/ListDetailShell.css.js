import { themedScrollFadeBlockStyles } from '../../themes/scroll-fade-styles.js';

export default /*css*/ `
sn-list-detail-shell {
  display: grid;
  grid-template-columns: var(--sn-list-detail-sidebar-width) minmax(0, 1fr);
  min-width: 0;
  min-height: var(--sn-list-detail-min-height);
  height: var(--sn-list-detail-height);
  border: 1px solid var(--sn-list-detail-border);
  border-radius: var(--sn-list-detail-radius);
  background: var(--sn-list-detail-bg);
  color: var(--sn-list-detail-color);
  font-family: var(--sn-font);
  overflow: hidden;

  &[hidden] {
    display: none !important;
  }

  &[detail-mode="compact"] {
    --sn-list-detail-main-padding: var(--sn-list-detail-compact-main-padding, 8px);
    --sn-list-detail-header-min-height: var(--sn-list-detail-compact-header-min-height, 36px);
  }

  & .sn-list-detail-sidebar,
  & .sn-list-detail-main {
    display: grid;
    grid-template-rows: auto minmax(0, 1fr) auto;
    box-sizing: border-box;
    min-width: 0;
    min-height: 0;
  }

  & .sn-list-detail-sidebar {
    border-inline-end: 1px solid var(--sn-list-detail-border);
    background: var(--sn-list-detail-sidebar-bg);
  }

  & .sn-list-detail-main {
    background: var(--sn-list-detail-main-bg);
  }

  /* Both headers share one block size; actions and the description line fit inside it,
     so the list and detail headers stay aligned whatever each one holds. */
  & .sn-list-detail-header {
    display: flex;
    align-items: center;
    gap: var(--sn-list-detail-header-gap);
    box-sizing: border-box;
    min-width: 0;
    block-size: var(--sn-list-detail-header-min-height);
    padding: var(--sn-list-detail-header-padding);
    border-block-end: 1px solid var(--sn-list-detail-border);
    background: var(--sn-list-detail-header-bg);
  }

  & .sn-list-detail-icon {
    flex: 0 0 auto;
    color: var(--sn-list-detail-icon-color);
    font-size: var(--sn-list-detail-icon-size);
    line-height: 1;
  }

  & .sn-list-detail-heading {
    display: flex;
    flex: 1 1 auto;
    align-items: baseline;
    gap: var(--sn-list-detail-header-gap);
    min-width: 0;
  }

  & .sn-list-detail-title,
  & .sn-list-detail-description {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  & .sn-list-detail-title {
    flex: 0 1 auto;
    color: var(--sn-list-detail-title-color);
    font-size: var(--sn-list-detail-title-size);
    font-weight: var(--sn-list-detail-title-weight);
    text-transform: var(--sn-list-detail-title-transform);
  }

  & .sn-list-detail-description {
    flex: 1 1 0;
    color: var(--sn-list-detail-description-color);
    font-size: var(--sn-list-detail-description-size);
  }

  & .sn-list-detail-list,
  & .sn-list-detail-body {
    min-width: 0;
    min-height: 0;
    overflow: auto;
    ${themedScrollFadeBlockStyles}
  }

  & .sn-list-detail-list {
    padding: var(--sn-list-detail-list-padding);
  }

  & .sn-list-detail-body {
    padding: var(--sn-list-detail-main-padding);
  }

  & .sn-list-detail-list-empty,
  & .sn-list-detail-empty {
    padding: var(--sn-list-detail-empty-padding);
  }

  &[has-detail] .sn-list-detail-empty,
  &:not([has-detail]) .sn-list-detail-body {
    display: none;
  }

  @media (max-width: 720px) {
    grid-template-columns: 1fr;
    grid-template-rows: minmax(180px, 40%) minmax(0, 1fr);

    & .sn-list-detail-sidebar {
      border-inline-end: 0;
      border-block-end: 1px solid var(--sn-list-detail-border);
    }
  }
}
`;
