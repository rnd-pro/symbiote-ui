// Shared ambient types for layout/**, node/**, tree/**, viewport/**,
// navigation/**, list/**, inspector/**, board/**, interactions/**, plugins/**
// and the root webmcp.js/discover.js/cli.js files.
//
// Registers this codebase's custom elements on HTMLElementTagNameMap so that
// `document.createElement(tag)` / `el.closest(tag)` / `el.querySelector(tag)`
// (with an exact tag-name selector) resolve to the real component class
// instead of the generic `Element`.

import type { Layout } from '../layout/Layout/Layout.js';
import type { LayoutNode } from '../layout/LayoutNode/LayoutNode.js';
import type { PanelMenu } from '../layout/PanelMenu/PanelMenu.js';
import type { GraphNode } from '../node/GraphNode/GraphNode.js';
import type { TreeView } from '../tree/TreeView/TreeView.js';

declare global {
  interface HTMLElementTagNameMap {
    'panel-layout': Layout;
    'layout-node': LayoutNode;
    'panel-menu': PanelMenu;
    'graph-node': GraphNode;
    'sn-tree-view': TreeView;
  }
}

export {};
