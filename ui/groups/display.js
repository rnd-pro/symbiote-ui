/**
 * Browser component group: registers the display elements and exports the
 * source path and diff helpers they use.
 * Needs DOM globals (a browser or Symbiote SSR) at import time.
 */

export { CodeBlock } from '../../display/CodeBlock/CodeBlock.js';
export {
  SourceViewer,
  buildDirectoryInfo,
  getSourceLanguage,
  isDirectoryLikePath,
} from '../../display/SourceViewer/SourceViewer.js';
export { SourceEditor } from '../../display/SourceEditor/SourceEditor.js';
export { SourceDiff } from '../../display/SourceDiff/SourceDiff.js';
export { normalizeDiffData, parseGitDiffPatch } from '../../display/source-contract.js';
export { LoadingOverlay } from '../../display/LoadingOverlay/LoadingOverlay.js';
export { StatusBadge } from '../../display/Badge/Badge.js';
export { StatusBanner } from '../../display/Banner/Banner.js';
export { EmptyState } from '../../display/EmptyState/EmptyState.js';
export { AsyncState } from '../../display/AsyncState/AsyncState.js';
export { MetricItem } from '../../display/Metric/Metric.js';
export { DataTable } from '../../display/DataTable/DataTable.js';
export { EventFeed } from '../../display/EventFeed/EventFeed.js';
export { OutputListPreview } from '../../display/OutputListPreview/OutputListPreview.js';
export { OutputGraphPreview } from '../../display/OutputGraphPreview/OutputGraphPreview.js';
export { StatusRibbon } from '../../display/StatusRibbon/StatusRibbon.js';
export { Tooltip } from '../../display/Tooltip/Tooltip.js';
export { Toast, ToastRegion } from '../../display/Toast/Toast.js';
export { ProgressBar, ProgressRing, Spinner } from '../../display/Progress/Progress.js';
export { Skeleton } from '../../display/Skeleton/Skeleton.js';
export { StatusLight } from '../../display/StatusLight/StatusLight.js';
export { DescriptionList, DescriptionItem } from '../../display/DescriptionList/DescriptionList.js';
export { Timeline, TimelineItem } from '../../display/Timeline/Timeline.js';
export { Avatar } from '../../display/Avatar/Avatar.js';
export { Tag } from '../../display/Tag/Tag.js';
export { default as Chart } from '../../display/Chart/Chart.js';
export { default as OperationsOverview } from '../../display/OperationsOverview/OperationsOverview.js';
export { default as Tour } from '../../display/Tour/Tour.js';
export { default as Carousel } from '../../display/Carousel/Carousel.js';
export { default as QrCode } from '../../display/QrCode/QrCode.js';
export { default as VideoPlayer } from '../../display/VideoPlayer/VideoPlayer.js';
