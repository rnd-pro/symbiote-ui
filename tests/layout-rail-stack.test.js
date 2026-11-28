import { acquireCurrentTestFileLock } from './test-lock.js';
await acquireCurrentTestFileLock(import.meta.url);

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const layoutSource = new URL('../layout/Layout/Layout.js', import.meta.url);
const layoutStyles = new URL('../layout/Layout/Layout.css.js', import.meta.url);
const layoutTemplate = new URL('../layout/Layout/Layout.tpl.js', import.meta.url);
const dockShellSource = new URL('../chat/AgentDockShell/AgentDockShell.js', import.meta.url);
const treePanelStyles = new URL('../tree/TreePanel/TreePanel.css.js', import.meta.url);
const layoutNodeStyles = new URL('../layout/LayoutNode/LayoutNode.css.js', import.meta.url);

test('native R2 rails render without synthetic rail-button presentation', async () => {
  let [layout, template, styles] = await Promise.all([
    readFile(layoutSource, 'utf8'),
    readFile(layoutTemplate, 'utf8'),
    readFile(layoutStyles, 'utf8'),
  ]);

  // No synthetic button zones in the template.
  assert.doesNotMatch(template, /layout-drawer-launcher/);
  assert.doesNotMatch(template, /layout-rail-stack/);
  assert.doesNotMatch(template, /rail-stack-btn/);
  assert.doesNotMatch(template, /launcher-list/);
  assert.doesNotMatch(template, /rail-stack-list/);
  assert.doesNotMatch(template, /startLauncherItems/);
  assert.doesNotMatch(template, /endLauncherItems/);
  assert.doesNotMatch(template, /railStack\w*Items/);
  assert.doesNotMatch(template, /onLauncherClick/);
  assert.doesNotMatch(template, /onRailStackClick/);

  // No synthetic button state or proxy routing in the provider.
  assert.doesNotMatch(layout, /onLauncherClick/);
  assert.doesNotMatch(layout, /onRailStackClick/);
  assert.doesNotMatch(layout, /_syncDrawerLaunchers/);
  assert.doesNotMatch(layout, /_syncRailStack/);
  assert.doesNotMatch(layout, /_activateStackedRail/);
  assert.doesNotMatch(layout, /getDrawerRailDescriptors/);
  assert.doesNotMatch(layout, /registerRailStackContributor/);
  assert.doesNotMatch(layout, /unregisterRailStackContributor/);
  assert.doesNotMatch(layout, /railStack\w*Items/);
  assert.doesNotMatch(layout, /hasRailStack/);
  assert.doesNotMatch(layout, /hasStartLaunchers/);
  assert.doesNotMatch(layout, /hasEndLaunchers/);
  assert.doesNotMatch(layout, /rail-stack-active/);
  assert.doesNotMatch(layout, /drawer-start-launchers/);
  assert.doesNotMatch(layout, /drawer-end-launchers/);

  // No synthetic button styles, and native collapsed rails are never hidden.
  assert.doesNotMatch(styles, /\.layout-drawer-launcher/);
  assert.doesNotMatch(styles, /\.layout-rail-stack-btn/);
  assert.doesNotMatch(styles, /\.rail-stack-list/);
  assert.doesNotMatch(styles, /\.launcher-list/);
  assert.doesNotMatch(styles, /\[drawer-rail\]\[drawer-rail-collapsed\][\s\S]{0,160}?display:\s*none/);
});

test('mobile panel rail slides allow horizontal gestures alongside vertical panel scrolling', async () => {
  let styles = await readFile(layoutStyles, 'utf8');
  let treeStyles = await readFile(treePanelStyles, 'utf8');
  let slideRules = styles.match(/layout-node\[mobile-panel-rail-item\]\[node-type='panel'\]\s*\{[^}]*\}/g) || [];

  assert.equal(
    slideRules.filter((rule) => /touch-action:/.test(rule)).length,
    2,
    'both owner and nested panel layouts declare the slide gesture contract'
  );
  for (let rule of slideRules.filter((candidate) => /touch-action:/.test(candidate))) {
    assert.match(rule, /touch-action:\s*pan-x pan-y pinch-zoom;/);
  }
  let excludedRules = styles.match(/layout-node\[mobile-panel-rail-excluded\]\[node-type='panel'\]\s*\{[^}]*\}/g) || [];
  assert.equal(excludedRules.length, 2, 'both rail owners hide panels that opt out of mobile swiping');
  for (let rule of excludedRules) assert.match(rule, /display:\s*none !important;/);
  assert.match(treeStyles, /\.sn-tree-panel-content\s*\{[^}]*overflow:\s*auto;[^}]*touch-action:\s*pan-x pan-y pinch-zoom;/);
});

test('mobile panel rail slides keep the drawer touch surface and hand inline overscroll to the row', async () => {
  let styles = await readFile(layoutStyles, 'utf8');

  // A rail slide replaces the drawer as the mobile touch surface, so it must
  // carry the two guarantees the drawer projection gave a thumb: the widened
  // header gap that makes a requested 44px target real, and inline chaining
  // through any component that contains overscroll for its own scroll area.
  // Without the second one a swipe back from a code block never reached the
  // row (measured: the rail stayed put until inline chaining was released).
  let parity = styles.match(
    /layout-node\[mobile-panel-rail-item\]\[node-type='panel'\]\s*\{[^}]*--header-effective-gap/
  );
  assert.ok(parity, 'the rail slide widens the header gap from the same hit-size token');
  assert.match(
    styles,
    /--header-effective-gap:\s*max\(\s*var\(--sn-layout-header-gap[^)]*\),\s*calc\(var\(--sn-layout-header-button-hit-size/,
    'the gap comes from the theme tokens, not from a pixel written here'
  );
  // The parity block carries its own explanations, so a fixed-width regex
  // window cannot reach across them; take the block by its own sentinel instead.
  let parityStart = styles.indexOf('&[mobile-panel-rail-enabled],');
  assert.notEqual(parityStart, -1, 'the rail declares its own touch-surface block');
  let parityBlock = styles.slice(parityStart);

  assert.match(
    parityBlock,
    /layout-node\[mobile-panel-rail-item\]\[node-type='panel'\][\s\S]{0,2000}?\.panel-header\s*\.panel-actions\s*\{\s*overflow:\s*visible;/,
    'the header releases the grown target instead of clipping it back'
  );
  assert.match(
    parityBlock,
    /\.header-btn\s*\{\s*z-index:\s*1;\s*\}/,
    'the control is lifted above the panel content it overlaps'
  );

  let chaining = styles.match(/layout-node\[mobile-panel-rail-item\]\s*\*\s*\{[^}]*\}/);
  assert.ok(chaining, 'descendants of a rail slide release inline overscroll to the row');
  assert.match(chaining[0], /overscroll-behavior-inline:\s*auto;/);
  assert.doesNotMatch(chaining[0], /overscroll-behavior-block/, 'the panel keeps its own vertical containment');
});

test('native R2 rails share one dock edge as equal regions with a gap', async () => {
  let [layout, styles] = await Promise.all([
    readFile(layoutSource, 'utf8'),
    readFile(layoutStyles, 'utf8'),
  ]);

  // One dock edge per side: START stays inline-start, END stays inline-end.
  assert.match(styles, /layout-node\[mobile-dock='start'\][\s\S]*?inset-inline-start:\s*0;/);
  assert.match(styles, /layout-node\[mobile-dock='end'\][\s\S]*?inset-inline-end:\s*0;/);

  // Equal vertical regions driven by per-rail count/index with a uniform gap.
  assert.match(styles, /--sn-layout-rail-count/);
  assert.match(styles, /--sn-layout-rail-index/);
  assert.match(styles, /--sn-layout-rail-gap|--sn-layout-native-rail-gap/);
  assert.match(
    styles,
    /layout-node\[drawer-rail\]\[drawer-rail-collapsed\][\s\S]*?block-size:\s*calc\(/
  );
  assert.match(
    styles,
    /layout-node\[drawer-rail\]\[drawer-rail-collapsed\][\s\S]*?inset-block-start:\s*calc\(/
  );

  // Single owner: this layout's own nodes, deduped by dock + panel identity.
  assert.match(layout, /_syncNativeRailRegions/);
  assert.match(layout, /getOwnedLayoutNodes\((?:this|layout),\s*'layout-node\[drawer-rail\]\[drawer-rail-collapsed\]'\)/);
  assert.match(layout, /--sn-layout-rail-count/);
  assert.match(layout, /--sn-layout-rail-index/);
  assert.match(layout, /dataset\?\.drawerPanelId/);
});

test('native R2 rails keep a single owner with no inner/outer duplicates', async () => {
  let [layout, shell] = await Promise.all([
    readFile(layoutSource, 'utf8'),
    readFile(dockShellSource, 'utf8'),
  ]);

  // No cross-layout contributor/host registries on the provider.
  assert.doesNotMatch(layout, /_railStackContributors/);
  assert.doesNotMatch(layout, /_railStackHosts/);
  assert.doesNotMatch(layout, /_railStackRegistry/);
  assert.doesNotMatch(layout, /rail-stack-suppressed/);
  assert.doesNotMatch(layout, /rail-stack-count/);

  // No nested-layout rail merging from the dock shell: each panel-layout
  // owns exactly its own collapsed rails.
  assert.doesNotMatch(shell, /registerRailStackContributor/);
  assert.doesNotMatch(shell, /unregisterRailStackContributor/);
  assert.doesNotMatch(shell, /RailStack/i);
});

test('native R2 rails preserve open/close/swipe/focus lifecycle', async () => {
  let [layout, styles] = await Promise.all([
    readFile(layoutSource, 'utf8'),
    readFile(layoutStyles, 'utf8'),
  ]);

  // Drawer open/close API and single-active semantics stay on the provider.
  assert.match(layout, /openDrawer\(dock, panelId\)/);
  assert.match(layout, /closeDrawer\(/);
  assert.match(layout, /toggleDrawer\(/);
  assert.match(layout, /_resyncDrawerProjection/);

  // Swipe lifecycle stays on native rail surfaces and drawer content.
  assert.match(layout, /_onDrawerRailPointerDown/);
  assert.match(layout, /_onDrawerPointerMove/);
  assert.match(layout, /_onDrawerPointerUp/);
  assert.match(layout, /layout-node\[drawer-rail\]\[drawer-rail-collapsed\]\[data-drawer-dock\]/);
  assert.match(layout, /drawer-open/);
  assert.match(layout, /drawer-expanded/);

  // Collapsed native rails keep their visible icon affordance.
  assert.match(styles, /layout-node\[drawer-rail\]\[drawer-rail-collapsed\][\s\S]*?\.type-btn\s*\{[\s\S]*?display:\s*flex !important;/);
  // Collapsed rails keep an interactive collapse affordance.
  assert.match(styles, /layout-node\[drawer-rail\]\[drawer-rail-collapsed\][\s\S]*?\.collapse-btn\s*\{/);
});

test('native R2 rails meet the three accepted visual criteria', async () => {
  let [layout, styles] = await Promise.all([
    readFile(layoutSource, 'utf8'),
    readFile(layoutStyles, 'utf8'),
  ]);

  // 1. Collapsed rails show only the centered panel icon: the collapse
  // chevron glyph is hidden while the button keeps hit-area/keyboard/aria.
  assert.match(
    styles,
    /layout-node\[drawer-rail\]\[drawer-rail-collapsed\][\s\S]*?\.collapse-btn\s*>\s*\.material-symbols-outlined\s*\{[\s\S]*?visibility:\s*hidden;/
  );

  // 2. Stacked-region gap follows the shared panel-separation baseline
  // (split resizer thickness), never a hardcoded rail-only value.
  assert.match(styles, /--sn-layout-native-rail-gap:\s*var\(--sn-layout-rail-gap,\s*var\(--sn-layout-resizer-thickness,\s*2px\)\)/);

  // 3. One native END reserve allocation: the outer primary stays
  // full-bleed when a nested layout owns END rails, so both rails share
  // the single END column at the viewport edge.
  assert.match(
    styles,
    /layout-node\[mobile-dock='primary'\]:has\(panel-layout\[drawer-end-rail\]\)\s*\{[\s\S]*?inset-inline-end:\s*0;/
  );

  // Rails sit in natural dock slots: no negative inset overrides that push
  // nodes under ancestor clipping.
  assert.doesNotMatch(layout, /inset-inline-end.*offset|parentRight|targetRight/);
});

test('mobile panel rail re-collects panels the host restores on a later frame', async () => {
  let layout = await readFile(layoutSource, 'utf8');

  // A layout that another row collected has no row of its own; it must stand
  // down before it builds a second, disagreeing button group.
  assert.match(
    layout,
    /_syncMobilePanelRail\(\)\s*\{[\s\S]{0,400}?hasAttribute\('mobile-panel-rail-child'\)\)\s*\{\s*rail\.hidden = true;\s*return;\s*\}/,
  );
  // Enabling the rail watches for panel insertions: a responsive projection
  // lands after the call that re-enables the rail, and without this the rail
  // keeps the partial set collected at enable time until the next resize.
  assert.match(
    layout,
    /rail\.hidden = !this\._mobilePanelRailEnabled;\s*this\._observeMobilePanelRailPanels\(\);/,
  );
  assert.match(layout, /this\._mobilePanelRailPanelObserver \|\|= new MutationObserver/);
  assert.match(layout, /observe\(this, \{ childList: true, subtree: true \}\)/);
  // Only panel-bearing mutations re-collect, so chat and media churn stay cheap.
  assert.match(layout, /node\.matches\?\.\('layout-node, panel-layout'\)/);
  assert.match(layout, /querySelector\?\.\('layout-node, panel-layout'\)/);
  assert.match(layout, /this\.#mobilePanelRailPanelMutation\(records\)\) this\._scheduleMobilePanelRailSync\(\)/);
  // Disabling or disconnecting stops the observer.
  assert.match(layout, /_observeMobilePanelRailPanels\(\)\s*\{[\s\S]{0,220}?this\._mobilePanelRailPanelObserver = null;/);
  assert.match(layout, /disconnectedCallback\(\)\s*\{[\s\S]{0,700}?this\._mobilePanelRailPanelObserver\?\.disconnect\(\);/);
});

test('mobile panel rail opens on the first panel until the reader chooses one', async () => {
  let [layout, styles] = await Promise.all([
    readFile(layoutSource, 'utf8'),
    readFile(layoutStyles, 'utf8'),
  ]);

  // A host mounts panels progressively, so the panel that happened to be first
  // in the earliest collection is not the one the reader chose. Until an
  // explicit navigation or a settled thumb scroll says otherwise, the row opens
  // on the first panel of the current tree.
  assert.match(
    layout,
    /let previousKey = this\._mobilePanelRailChosen\s*\n?\s*\? \(rail\.querySelector\('\[aria-current="page"\]'\)\?\.dataset\.mobilePanelId \|\| this\._mobilePanelRailActiveKey\)\s*\n\s*: null;/,
  );
  // Asking for a panel by id is an intent of its own.
  assert.match(
    layout,
    /scrollToPanel\(panelId,[\s\S]{0,400}?this\._mobilePanelRailChosen = true;\s*this\._scrollToRailEntry\(entry\);/,
  );
  // Only a thumb or a key on this row may decide where the reader is; the
  // library scrolls the row itself when panels arrive, and that must not be
  // mistaken for a choice the reader made.
  assert.match(layout, /addEventListener\('pointerdown', this\.\$\.onMobilePanelRailIntent, \{ capture: true, passive: true \}\)/);
  assert.match(layout, /addEventListener\('keydown', this\.\$\.onMobilePanelRailIntent, \{ capture: true \}\)/);
  assert.match(
    layout,
    /if \(this\._mobilePanelRailIntent\) this\._mobilePanelRailChosen = true;\s*this\._mobilePanelRailIntent = false;/,
  );
  // Chrome's scroll anchoring compensates for the panels that arrive
  // inline-start and would push the row to its end; the library keeps the
  // current slide aligned itself.
  assert.match(styles, /\[mobile-panel-rail-enabled\]\s*\{[\s\S]{0,900}?overflow-anchor:\s*none;/);
});

test('mobile panel rail geometry stays inside the rail breakpoint and never fights the reader', async () => {
  let [layout, nodeStyles] = await Promise.all([
    readFile(layoutSource, 'utf8'),
    readFile(layoutNodeStyles, 'utf8'),
  ]);

  // Flattening a split or a nested container into a slide is rail-only geometry.
  // Gated to the rail's own breakpoint, an attribute written at the wrong width
  // costs the reader a missing row; ungated, it dissolves the desktop split.
  assert.match(
    nodeStyles,
    /@media \(max-width: 760px\) \{[\s\S]*?&\[mobile-panel-rail-item\]\[node-type='split'\] \{/,
  );
  assert.match(
    nodeStyles,
    /@media \(max-width: 760px\)[\s\S]{0,900}?&\[mobile-panel-container\]\[node-type='panel'\] \{/,
  );
  // Re-anchoring the row when panels arrive must not snatch it back while a
  // thumb is on it — the reader owns the gesture until it settles — and a host
  // that cannot scroll must not be asked to.
  assert.match(
    layout,
    /if \(activeEntry && !this\._mobilePanelRailIntent && typeof this\.scrollTo === 'function'\) \{[\s\S]{0,400}?this\._scrollToRailEntry\(activeEntry(?:,\s*\{[\s\S]*?\})?\);/,
  );
  // Once the row is gone a pending thumb cannot decide anything, so it must not
  // credit a later library scroll with a choice the reader never made.
  assert.match(
    layout,
    /if \(!this\._mobilePanelRailEnabled \|\| !this\._mobilePanelEntries\?\.length\) \{[\s\S]{0,200}?this\._mobilePanelRailIntent = false;\s*return;\s*\}/,
  );
});

test('mobile panel rail navigation is a labelled group of real buttons', async () => {
  let [layout, template] = await Promise.all([
    readFile(layoutSource, 'utf8'),
    readFile(layoutTemplate, 'utf8'),
  ]);

  // A landmark the reader can reach by keyboard, named, and absent from the
  // accessibility tree whenever the row is not the projection in use.
  assert.match(template, /<nav class="mobile-panel-rail" ref="mobilePanelRail" aria-label="[^"]+" hidden><\/nav>/);
  assert.match(layout, /this\.ref\.mobilePanelRail\?\.setAttribute\('aria-label', label\)/);
  assert.match(layout, /rail\.hidden = !this\._mobilePanelRailEnabled;/);
  // Each destination is a real button carrying its own panel title as the
  // accessible name, so it is announced without depending on an icon glyph.
  assert.match(layout, /button\.type = 'button';/);
  assert.match(layout, /button\.dataset\.mobilePanelId = entry\.key;/);
  assert.match(layout, /button\.textContent = entry\.title;/);
  // Exactly one destination reports itself as the panel being read, and the
  // marker moves instead of accumulating on every button.
  assert.match(
    layout,
    /if \(button\.dataset\.mobilePanelId === key\) button\.setAttribute\('aria-current', 'page'\);\s*else button\.removeAttribute\('aria-current'\);/,
  );
});
