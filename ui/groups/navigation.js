/**
 * Browser component group: registers the navigation elements and exports the
 * quick-open search helpers.
 * Needs DOM globals (a browser or Symbiote SSR) at import time.
 */

export { QuickOpen } from '../../navigation/QuickOpen/QuickOpen.js';
export {
  collectQuickOpenFilesFromSkeleton,
  fuzzyScore,
  searchQuickOpenItems,
} from '../../navigation/quick-open-utils.js';
export { SnBreadcrumb, SnBreadcrumbItem } from '../../navigation/Breadcrumb/Breadcrumb.js';
export { NavList, NavItem } from '../../navigation/NavList/NavList.js';
