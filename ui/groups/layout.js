/**
 * Browser component group: registers the layout elements and exports the
 * project tab badge renderer.
 * Needs DOM globals (a browser or Symbiote SSR) at import time.
 * Layout tree, routing and section helpers stay in the SSR-safe `symbiote-ui/layout`.
 */

export { Layout } from '../../layout/Layout/Layout.js';
export { LayoutNode } from '../../layout/LayoutNode/LayoutNode.js';
export { LayoutSidebar } from '../../layout/LayoutSidebar/LayoutSidebar.js';
export { LayoutShellMenu } from '../../layout/LayoutShellMenu/LayoutShellMenu.js';
export { CrossLayoutPortalBridge } from '../../layout/CrossLayoutPortalBridge/CrossLayoutPortalBridge.js';
export { ProjectTabs, renderTabBadges } from '../../layout/ProjectTabs/ProjectTabs.js';
export { default as SplitPanel } from '../../layout/SplitPanel/SplitPanel.js';
export { default as ScrollArea } from '../../layout/ScrollArea/ScrollArea.js';
export { default as FloatingPanel } from '../../layout/FloatingPanel/FloatingPanel.js';
export { default as AspectRatio } from '../../layout/AspectRatio/AspectRatio.js';
export { SectionHeader } from '../../layout/SectionHeader/SectionHeader.js';
