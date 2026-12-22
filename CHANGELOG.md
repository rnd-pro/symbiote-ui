# Changelog

All notable changes to `symbiote-ui` will be documented in this file.

## [Unreleased]

### Added

- `setRouteRedirect(redirect)` (`symbiote-ui/layout`, LayoutRouter): the redirect gets each route the URL reaches
  (`{ panel, subpath, params }`) and returns the parts to replace, or nothing. The router replaces the URL before it
  publishes the route, so URL listeners added after the router read only the replaced route instead of routing the
  original one first and a corrected one again. The graph hash helpers moved to `LayoutRouter/graph-hash.js` and
  are re-exported unchanged.
- Host text for `layout-sidebar` controls: `edit-label`, `reset-label`, `toggle-label` (with `aria-expanded`),
  `visibility-label` and `close-panel-label` (`{label}` names the item). The edit and visibility buttons report
  `aria-pressed`, section items keep their label as a tooltip when the sidebar is collapsed, and the sidebar
  buttons show the token focus ring. The built-in "Reset all layouts" text and its locale keys are gone.
- Host text for `cascade-theme-widget` and `cascade-theme-editor` (`themes/cascade-theme-labels.js`): trigger,
  heading, action and option names come from `*-label` attributes instead of English literals in the templates;
  the option groups are named groups. The notification widget popover takes its accessible name from its
  translated trigger label. The widget's compact sliders take their names from `brightness-label`,
  `contrast-label`, `chroma-label`, `hue-label` and `pattern-label`; a slider without one shows its control name,
  and a cut name keeps its full text as a tooltip.
- `default-dark` uses the shared header levels instead of its own list-detail (42 px, uppercase), tree panel
  and card title values; a header token contract test checks every exported theme and component stylesheet.
- `sn-section-header` (`symbiote-ui/ui/layout`): pane or section header with the geometry and type of a header level,
  host-supplied `heading`, `description` and `icon`, a default slot for inline meta and an `actions` slot. The title
  is a heading (aria-level 2 for pane, 3 for section) and keeps its full text as a tooltip when truncated. New level
  tokens `--sn-header-pane-icon-size`, `--sn-header-section-gap` and `--sn-header-section-icon-size`.
- Header level aliases for the tree panel toolbar (`--sn-tree-panel-toolbar-block-size`, pane block size) and title
  (`--sn-tree-panel-title-size`, `-weight`, new `-transform`; sentence case instead of a fixed uppercase), the source
  viewer header block size (pane, was the panel chrome height) and the kanban column title (section). The tree
  toolbar and the source viewer header beside it now share one block size. `sn-list-detail-shell` titles and
  description and the `layout-node` panel title keep their full text as a tooltip when truncated.
- Header levels (`themes/header-levels.js`, re-exported from `themes/Theme.js`): `--sn-header-panel-*`,
  `--sn-header-pane-*` and `--sn-header-section-*` define header geometry and title type once for the default
  provider theme and the cascade theme. `--sn-layout-header-*`, the list-detail header and title tokens and
  `--sn-card-title-size`/`-weight` alias them, so the provider and the cascade theme no longer disagree on list-detail
  headers (provider 42 px, uppercase, weight 600, transparent; now 36 px, no casing, weight 650, raised, as the
  cascade theme had). Section labels are sentence case.
- Narrow entry points beside the unchanged `symbiote-ui/ui` umbrella: component groups `symbiote-ui/ui/control`,
  `ui/display`, `ui/surface`, `ui/list`, `ui/layout`, `ui/chat`, `ui/canvas`, `ui/menu`, `ui/navigation` and
  `ui/notifications`, each registering one category and exporting the umbrella's bindings for it; the Node-safe
  `symbiote-ui/ui/helpers` (shared styles, dialogs, host adapters, overlay and focus helpers) and `symbiote-ui/contracts`
  (resource tree, source document and persistence contracts). `symbiote-ui/layout` also exports the graph hash helpers
  and `FocusController`.
- `sn-data-table`: `--sn-data-table-header-white-space` (default `nowrap`) lets a host wrap long header labels, so a
  column is as wide as its cells rather than its label.
- Chat events in the transcript: messages with `role: 'event'` render as compact rows (icon, class marker, title,
  summary, status, source, time) with their details and links collapsed, observed events with a solid rule and
  configuration with a dashed one. Consecutive events fold into one collapsed group. All text comes from the host:
  the `event` part (`chat/chat-event-items.js`) and the `eventGroupTitle` and `eventFilter` options of
  `buildChatMessageItems`, which also takes `startIndex`. Event links emit `chat-event-link-open` with `kind` and
  `id`. Run summary meta accepts host-described `chips`.
- `chat-transcript` is keyed by item id (keyed Itemize): items get stable ids (`id`, the idempotency `key` or the
  absolute position) and their message range, so an item keeps its element and its opened rows when items are
  inserted before it; `findMessageItem(index)` returns the element of a message index.
- `sn-tree-panel` options: `horizontal-overflow="scroll"` keeps full item names on one line and scrolls only the
  tree content sideways (trackpad and Shift + wheel), with the filter fixed; the default `ellipsis` keeps truncating
  names to the panel width. `hide-kind` keeps each item kind in the accessible text of its row without drawing it.
- `layout-sidebar` groups: `setPinnedSections()` adds a pinned group after the main list, behind a thin divider, with
  a header labelled by the host (`pinned-label`) that collapses it and emits `sidebar-pinned-toggle`;
  `setPinnedCollapsed()` restores that state silently. Both groups share one scroll area and row styling: the pinned
  group sits at the bottom while everything fits and scrolls with the list otherwise. The host `heading` attribute
  titles the main list. Section items are focusable links with `aria-current`, Enter or Space
  selects one and the arrow keys, Home and End move between the items of both groups. `registerSection()` keeps a
  host `group` and `getSections({ group })` filters by it.
- `project-tabs` tab badges, pinning, reordering and overflow handling. A tab descriptor takes `title` (tooltip),
  `pinned` (pinned tabs come first and cannot be closed) and `badges` (`{ kind, count, label }`: running, decision
  and error counts as `sn-badge`, unseen as a dot; zero counts are hidden; the label is the host text for the
  tooltip and accessible name). Drag and drop or Alt+Arrow reorders a tab inside its group and emits
  `project-tabs-reorder`; a right click emits `project-tabs-menu`; `show-list` adds a list button that emits
  `project-tabs-list`. The active tab scrolls into view and a vertical wheel scrolls an overflowing strip.
  `renderTabBadges` (exported from `symbiote-ui/ui`) renders the same badges in a host list.
- `sn-kanban-board` default cards carry their full title as the tooltip of the clamped title.
- `sn-async-state` (`display/AsyncState`): one region element for loading, refreshing, ready, empty, partial and
  failed states, composed from `sn-skeleton`, `sn-progress-bar`, `sn-empty-state`, `sn-banner` and `sn-button`.
  All text comes from host attributes; a 250 ms delay and a 400 ms minimum display (`delay`, `min-visible` or the
  `--sn-async-state-*` tokens) avoid flicker; `aria-busy` on the host, one `status-text` line and an
  `async-state-retry` event. See docs/runtime-ui-construction.md, "Async Region States".
- Feedback primitives for async regions: `sn-button` `loading` keeps the tab stop and focus of the pressed button
  (activation stays blocked); `sn-skeleton` inside a busy region is `aria-hidden` without a role of its own;
  `sn-empty-state` observes `variant` (error is `role="alert"`), takes `label` as its accessible name and has
  `title` and `action` slots; `sn-loading-overlay` sets `hidden` after its fade, marks its parent `aria-busy` while
  shown, takes `label` and `failed-text` and has `fail()`; `sn-spinner` and `sn-progress-ring` carry their own styles
  and, like `sn-progress-bar`, take `label`; `sn-toast` uses `role="status"`, or `role="alert"` for errors, inside a
  persistent `aria-live` region, takes `dismiss-label` (`dismissLabel` in `ToastRegion.show`) and emits `dismiss`;
  `sn-banner` `running` without an icon shows a built-in spinner cue. `prefers-reduced-motion: reduce` maps the
  motion tokens to the disabled preset in themes/default-provider.css.
- `createStateSync` (`core/state-sync.js`) exposes its connection state: a `status` getter (`idle`, `connecting`,
  `open`, `closed`) and an `onStatus` option of `connect`, called on every change including each reconnect attempt.

### Changed

- One `escapeHtml` (`display/escape-html.js`, still exported from `display/markdown-formatter`) replaces the
  copies in QuickOpen, SourceDiff, TimelineEditor, NotificationEditor, the network approval page and the media
  studio surface. It also escapes `'`, so its output is safe in single-quoted attributes.
- `createStateSync`: `disconnect()` is final. It no longer lets the closing socket schedule a reconnect, cancels a
  pending one and reports `idle`; call `connect()` again to resume.

### Fixed

- `chat-composer`: the send button had no accessible name and stayed `aria-busy="false"` while a message was on
  its way. `setSendLabels({ send, stop })` gives it host text for both modes, and it is `aria-busy="true"` in the
  stop mode; the icon is hidden from assistive technology.
- `sn-card[interactive]`: the card had `role="button"` and a tab stop but ignored Enter and Space. Both now
  click it when the card itself has focus.
- `sn-tree-view`: every branch toggle was a tab stop announced by its icon name (`chevron_right`). The toggle
  is now a pointer target only; the row keeps `aria-expanded` and the arrow keys expand and collapse it.
- `sn-list-item`: a label or description cut to the row width could not be read; both keep their full text as a
  tooltip.
- `sn-tree-panel`: the filter input had a placeholder but no accessible name. It is named by the new `filter-label`
  host attribute, or by its placeholder text; the region name without a `title` is localized (`tree.label`) instead
  of the English "Navigation Tree".
- `code-block`: after a layout move (disconnect and reconnect without a new render) a registered content-slot
  composer no longer ran on later markdown replacements; the block observes its markdown body again on reconnect.
- `graph-node`: the content link and item links took any URL scheme from node data (`javascript:` included). Only
  http, https, mailto and relative links become hrefs now (the chat link allow-list); a rejected content link is hidden.
- `sn-timeline-editor`: the track mute buttons did nothing. They report `aria-pressed`, start pressed for tracks with
  `muted: true`, and emit a cancelable `track-mute-change` ({ trackId, muted }); the icon shows the current state.
- `project-tabs`: tabs, the add and list buttons and the close button show the token focus ring on keyboard focus; a
  focused close button is visible (it was transparent until hover).
- `sn-list-detail-shell`: the list and detail headers share one block size (the header min-height token); actions and
  the detail description fit inside it, and the description sits on the title line. The list title sits in the same
  heading element as the detail title, so hiding it keeps the list actions at the end. Before, a 28 px action or a
  description made one header 7 to 9 px taller than the other.
- `sn-select`: a sync after the first collected the copies in its own native select, so every later option change
  doubled the list (3 authored options became 5 after adding one). It now reads only the authored options.
- Package metadata: published 0.3.0-alpha.71 to 0.3.0-alpha.77 declare the peer `@symbiotejs/symbiote@3.8.0-webmcp.2`,
  so npm installs that copy beside a 3.11 host. 0.3.0-alpha.78 declares `^3.11.5`.
- `package.json` `sideEffects` lists `notifications/**/*.js`, so a bundler keeps the `notification-widget` and
  `notification-editor` registrations when they are imported only for their side effects.
- A finished answer stored with `parts` shows its run summary ("Worked for", with the meta chips) like a plain
  text answer.
- `chat-composer` footer selects follow the host value when the controls are set again after the user picked an
  option (the option `selected` state is set as a property).
- A run summary error chip wraps its text instead of widening the transcript.
- `sn-tree-view` keyboard navigation brings the focused row into view inside its own scroll container, including the
  icon and label of a deeply indented row when the tree scrolls sideways; `scrollSelectedIntoView()` does the same.
  A refresh of the items keeps keyboard focus on the row with the same id.
- `chat-composer`: the settings, plus, listening, microphone and send controls share one vertical centre. The input
  height follows a wrapped placeholder or text again when the placeholder changes or the input width changes (panel
  resize, sidebar toggle), so a long hint is not clipped at the top. The send hover uses
  `--sn-composer-send-hover-bg` for an enabled button only (the generic icon-button hover no longer overrides it),
  with a black or white icon chosen from the lightness of that background.
- `panel-menu`, `sn-kanban-board`, `quick-open` and `project-tabs` keep their document, window and wheel listeners
  across a layout move; document and window listeners are released in `destroyCallback`. `panel-menu` destruction
  runs again, and hiding the menu right after opening it no longer leaves a document listener. `graph-tabs` closes a tab from its close button.
  `Drag` adds its window listeners only during a drag and ends the drag on `pointercancel` (`onDrop` receives that
  event). `node-callout` drops its document-wide mutation observer and stops its frame loop while hidden or removed.
- `chat-composer`, `chat-transcript` and `chat-sidebar-shell`: icon buttons had fixed English titles (Voice input,
  Scroll to bottom ...) or no name (context remove, chat list toggle). `setControlLabels(labels)` on the composer and
  the transcript and the `collapseNavLabel` / `expandNavLabel` properties of the sidebar take host text; a voice
  control title given to `setVoiceControls` names its button. The chat list header uses the pane header level (36 px,
  no uppercase).
- `project-tabs[stale]` dims the tab badges while the host marks their data as possibly out of date.

## [0.3.0-alpha.78] - 2026-12-19

### Added

- Optional desktop shell and local agent connection (`docs/desktop.md`): the Tauri 2 plugin crate
  `crates/symbiote-desktop` (service supervision, login-shell PATH, settings, page snapshots, drawing in a covered
  window; not in the npm package) and the dependency-free entrypoints `symbiote-ui/desktop`,
  `symbiote-ui/desktop/node`, `symbiote-ui/mcp/http`, `symbiote-ui/webmcp/relay-server` and
  `symbiote-ui/webmcp/relay-client`.
- Narrow public entrypoints `symbiote-ui/control/button` (`sn-button`) and `symbiote-ui/control/slider`
  (`sn-slider`), so bundled consumers that honour the exports map can register only those controls.
- `sn-tree-view` row actions: an item's `actions` (`{ id, icon, label, pressed }`) render as icon buttons at the end
  of its row (visibility, lock, pick and the like) and emit `sn-tree-action` with the item, the action id and its
  pressed state, without selecting the row. The focused row and its actions hold the tree's single tab stop, so a
  row reached with the arrow keys has its actions one Tab away.
- `project-tabs` `hide-add` attribute for hosts whose tab set is fixed.
- `sn-source-diff` `readonly` attribute for view-only diffs: it hides the accept, reject and request-changes
  buttons, the hunk actions and the line comment triggers.
- `parseGitDiffPatch` and `normalizeDiffData` are exported from `symbiote-ui/ui`, so hosts can feed
  `sn-source-diff` from a raw `git diff` patch.

### Changed

- Moved to Symbiote.js 3.11.5. Since 3.9 a nested custom element owns the bindings in its light-DOM children, so
  templates that bind host state inside `sn-card`, `sn-badge`, `sn-tag`, `sn-banner`, `sn-button` or
  `sn-empty-state` content mark that element `process-inner-html="false"` (pack card and detail, Kanban board,
  chat list, the chat composer's send button, and the cascade lab's graph explorer and list-detail shells). A
  test scans every component template for host bindings left inside a nested custom element.

### Fixed

- `parseGitDiffPatch` follows the line counts of each hunk header, so a removed `-- text` line or an added
  `++ text` line is shown as hunk content instead of being dropped as a `---` or `+++` file header.
- `chat-sidebar-item` and `chat-sidebar-sub-item` read, subscribe to and bind their computed `+hasChildren` and
  `+hasStatus` keys with the `+` prefix. The bare names were separate keys that never updated, so a row with sub
  chats never showed its expand control and a row status icon stayed hidden. The sub row also names its expand
  control.

## [0.3.0-alpha.77]

### Removed

- The presenter visuals and show helpers moved to `robla/player/visual` and are
  deleted here: `chat/presenter-cursor.js`, `presenter-hose`, `presenter-rig`,
  `presenter-rig-masks`, `presenter-rig-route`, `presenter-kinematics`,
  `presenter-gesture-policy`, `presenter-marker-geometry`, `presenter-text-selection`,
  and the `show-*` modules (attention, action-lifecycle, alignment, audio, contracts,
  interaction, media, readiness, scroll, soundscape, soundscape-cues, soundscape-score,
  state). Their package exports and the `index.js` / `ui/index.js` re-exports are removed.
  Import them from `robla/player/visual` instead.

### Changed

- `chat/show-runtime` re-exports `robla/lesson`: the lesson parser, resolver, stroke
  engine, `show-md-runtime`, speech engine and text, voice listener, intent and answer
  moved to robla. The per-file exports `chat/show-md-*.js`, `chat/show-stroke-engine.js`,
  `chat/show-speech-engine.js`, `chat/show-voice-*.js` and the duplicate `chat/show-md-v1.js`
  (use `robla/parser`) are removed; import from `symbiote-ui/chat/show-runtime` or
  `robla/lesson` / `robla/voice`.
- `symbiote-ui` depends on `robla`.
- The show event schema accepts `robla-show-v1` alongside `symbiote-show-v1`.

## [0.3.0-alpha.71] - 2026-08-02

### Fixed

- Gesture-derived click suppression inside drawers no longer lets a tree row or
  other interactive content steal the synthesized click that concludes a
  completed rail swipe: the drawer click-capture gate now distinguishes
  gesture-tagged tokens from rail-collapse tokens, always consuming the
  gesture's own click while leaving bona fide user taps on content rows
  free. (`Layout._ignoreNextDrawerClick` now carries `gesture: true` only
  when the token originated from a drag.)
- A drawer that was open before a rotation came back open without its modal
  contract: `_syncDrawerProjection` re-applies `role`, `aria-modal` and the
  background `inert` state for a dock that is still open, so crossing a
  breakpoint no longer leaves a live background and no focus trap.
- A drag that outlived a rotation no longer commits against geometry that no
  longer exists. A resize cancels the gesture the way `pointercancel` does, and
  a release that follows a rotation is treated as a cancel as well, because the
  resize event is not guaranteed to arrive first. The signal is the viewport
  inline size with a two-pixel tolerance, since a drawer tracking the finger
  changes its own box.
- The `window` resize listener is attached even when a `ResizeObserver` is
  available: the event lands in the same turn, the observer callback on a later
  frame.
- A short quick swipe can open a drawer again. The commit rule compared the
  whole travel against half the drawer width, so anything shorter was ignored no
  matter how fast the finger moved. Velocity is now taken from the trailing
  100ms of the gesture and a flick commits on direction alone, for every source
  and for both docks; slow drags keep the distance rule.

- Programmatic chat composer updates now resize and scroll the input to the
  newest text without stealing focus, while changed drafts and real typing
  refresh the workspace's existing background activity.
- Unified timed live-caption segmentation with rendered captions. Authored live
  speech now keeps exact text and word timing while using the same bounded
  five-word cue cadence, so large vertical captions remain readable instead of
  failing on a full spoken turn.
- Added synchronous `presentFocusFrame()` projection with separate cursor and
  frame modes, media-time-driven marching ants, and returned target/frame
  geometry so live capture and offline rendering share the same focus pixels.

### Added

- Drawer panels keep the screen edge and move their content out from under
  notches and home indicators. `--sn-layout-drawer-safe-area-block-end`,
  `--sn-layout-drawer-safe-area-inline-start` and
  `--sn-layout-drawer-safe-area-inline-end` default to the matching
  `env(safe-area-inset-*)` value and fall back to `0px`, applied as padding with
  `background-clip: padding-box`.
- Drawer controls take icon size, visual control size and hit area as separate
  parameters and scale with the theme density tokens on both docks.



- Added C++ fenced-code syntax highlighting to the reusable Markdown and code-block renderers.
- Aligned the shared agent Show composition with the accepted compact-player interaction model: the player now stays in a fixed region outside transcript scrolling, owns caption and optional TTS blocks, exposes detail and non-activating pointer-only video hooks, and sits inside a Cascade-themed responsive dock without consumer layout CSS. Native text selection now progressively extends the real Selection/Range on the provider-owned attention scheduler, and presenter clicks retain an expanding-circle receipt and browser-pixel coverage.

## [0.3.0-alpha.70] - 2026-07-27

### Added

- Extended the XR spatial-window assembly with the complete input and viewport seam: wheel and select-drag scroll relay to the live DOM with begin/update/end/cancel lifecycle, stable capture identity, derived grab deltas, per-window texture invalidation, and scroll offsets preserved across exit/re-entry (`xr-spatial-window-scroll-receipt-v1`); text selection drag through pointer down/move/up/cancel with stable capture and selection data read from the live DOM, never fabricated (`xr-spatial-window-selection-receipt-v1`); content focus, blur, and cancel for editable controls with real DOM focus and structured `dom-focus`/`dom-overlay` IME handoff data that never clones values or synthesizes text (`xr-spatial-window-focus-receipt-v1`); and a public per-window `updateWindowViewport` operation that updates the CSS viewport without remounting, preserves focus/form/selection/scroll, requests paint, and returns a transaction receipt with measured texture pixels (`xr-spatial-window-viewport-receipt-v1`). Resize commit now uses the same viewport operation and swaps texture and geometry on the same native mesh through the new public Three adapter `setPanelSize` per-panel operation, avoiding full-scene churn; resize commit and viewport receipts now report measured texture width/height.
- Added the public, product-neutral, SSR-safe XR spatial-window assembly (`symbiote-ui/xr/spatial-window-assembly` and `symbiote-ui/xr/spatial-window-contract`). One open layout instance maps to one XR window whose internal panel tree stays the live DOM content of that window. The assembly composes the existing HTML-in-Canvas renderer, panel host and input relay, Three/WebXR adapter and texture bridge, Meta-style external chrome, portable panel pose state, layout projection, cascade theme bridge, and frame timing primitives. It provides versioned layout descriptors, idempotent `syncLayouts` reconciliation, enter/exit/re-entry with session adopt/release and pose restore, focus and content-revision updates, controller/hand ray routing to external chrome or the live DOM relay, resize preview/commit/cancel with unscaled preview and transactional commit, explicit supported/unsupported/upload-failure fallback as data, dirty-gated uploads with zero idle frames, and per-window diagnostics. All receipts are data-only and schema-covered, and DOM/`THREE` dependencies are factory-injected so module evaluation stays Node-safe.
- Added the native spatial panel toolchain for XR: deterministic layout compilation, DOM capture, versioned snapshots and parity checks, Three/WebGL rendering, public `symbiote-ui/xr` exports, and the standalone Native Panels WebGL lab.
- Added strict XR spatial target, same-frame observation, stable audit, immutable content hit-map, and pre-root placement-receipt schemas. The Node-safe XR surface now includes column-major/root-relative math, metric top/front/right and stereo projections, a reference-only nonmetric axonometric pane, exact target/sample/audit verification, 30-frame/750-ms stability tracking, freshness-bound placement and panel select receipts, and Three.js adapter capabilities for world-locked root commit, trusted content selection, and spatial audit capture.
- Added `xr/chrome-theme.js` to derive concrete XR chrome colors and typography from the live default-provider theme instead of hardcoded values.
- Added `easeOutCubic` and `createXRScaleFadeTween`, plus an optional `panelTransitions` session setting for scale/fade panel transitions without changing store or receipt settlement.
- Added `createXRHapticsBridge`, renderer-neutral portable panel state and receipts, frame timing, retained final-session snapshots, and matching discover/schema/package contracts.
- Added a fullscreen control to each portable WebXR panel frame. It emits a host-owned `xr-panel-fullscreen-intent-v1` toggle intent, matching the existing `layout-node` fullscreen contract without adding viewport policy to persisted spatial pose state.

- Added a native held-audio stream contract to `VoiceRuntime` (`chat/voice-runtime.js`): `setHeldAudioStream(stream, { owned })` lets hosts reuse an already-authorized microphone stream for raw-audio capture without a second `getUserMedia` prompt. Ownership is deterministic — borrowed streams (default) are never stopped by runtime cleanup and stay held until replaced or cleared, while owned streams are stopped exactly once (on replace, clear, post-capture cleanup, or `destroy()`). A held stream without a live audio track rejects the capture start deterministically instead of silently falling back to `getUserMedia`; speech-recognition mode is unchanged. Stream cleanup now also releases recorder state on every cancel, stop, error, and dispose path.

### Changed

- `createXRPanelHost().mountPanel` now adopts a provided live element (`panel.element`) instead of always building a new one, and skips the container replacement when the element is already parented. This keeps live DOM state (drafts, scroll offsets) intact across viewport re-layout such as XR window resize commits.
- Three WebXR adapter chrome defaults now resolve from provider design tokens; explicit adapter color options still win.
- Portable panel state uses nested `canonical` and `current` sub-states.

### Fixed

- Fixed XR spatial-window default placement: unplaced layout descriptors no longer collapse onto the shared `XR_SPATIAL_WINDOW_DEFAULT_POSE` and overlap, and default placement is now a bounded deterministic capacity contract (`xr-spatial-window-placement-v2`). The Node-safe `symbiote-ui/xr/spatial-window-placement` lattice spans two user-facing radial arc tiers (1.96 m with four columns, 1.15 m with three columns) times a small set of vertical levels derived from the provider comfort envelope, so up to `XR_SPATIAL_WINDOW_PLACEMENT_CAPACITY` (24) default 0.8 m × 0.45 m windows are comfortable, above the floor, facing the viewer, and non-overlapping. Chord and level spacing adapt to each window's actual `sizeMeters`; when no safe non-overlapping slot exists the contract returns structured `placement-capacity-exhausted` data instead of an unsafe slot, and `syncLayouts` reports it as a per-layout error. Explicit descriptor poses still win byte-equivalently and become the reset canonical, batch placement resolves against all explicit poses in the batch before assigning defaults so input ordering cannot collide, stable re-syncs never move existing windows (including user-settled poses after drag), and slots freed by removal or drag are reusable. `resetWindowPose` and the chrome reset action are transactional: they restore a currently free canonical pose, re-resolve the lowest safe slot, or return a structured failure, and never overlap a live window. Window summaries and diagnostics expose live `defaultSlot` ownership (`null` for descriptor-posed windows and for windows that vacated their slot, so no duplicate live owners).
- Aligned the HTML-in-Canvas WebGL and WebGPU adapters with the current Chromium contracts: WebGL native arity 3 with an optional fourth config argument, the four supported sized formats, grouped config members, a canonical flag-era tuple, and the WebGPU two-dictionary copy signature. Invalid signatures and configurations now fail before native upload with bounded receipts. Synchronized the experimental origin-trial metadata with the official milestone range 148-150.
- Fixed portable panel receipts, deterministic sequence/layout revisions, paired interaction frames, select-end settlement, root-relative move/resize math, unscaled chrome coordinates, nominal frame-rate validation, final snapshot ownership, and resize settlement during panel transitions.
- Fixed native visual parity for transparent CSS borders and compound surface/text nodes: zero-alpha chrome remains hit-only, compound primitives keep unique identities, and appearance checks no longer report child-icon color as a missing control fill.

## [0.3.0-alpha.69] - 2026-07-26

### Added

- Added narrow public entrypoints so consumers can import only what they use instead of the full `symbiote-ui/ui` catalog: `symbiote-ui/contracts/resource-tree` (Node-safe resource-tree builder), `symbiote-ui/ui/locale.js`, `symbiote-ui/canvas/graph-explorer.js`, `symbiote-ui/icons/material-symbols`, `symbiote-ui/ui/host-adapters.js`, `symbiote-ui/ui/media` (registry, built-in image/YouTube adapters, and `sn-media-host`), `symbiote-ui/canvas/canvas-graph`, `symbiote-ui/layout/LayoutTree`, `symbiote-ui/layout/panel-layout`, and `symbiote-ui/control/segmented-control`. `ui/media/**/*.js` is now declared side-effectful, and component registry, discover, and Custom Elements metadata advertise the narrowest public specifier for `sn-segmented-control`, `cascade-theme-widget`, `cascade-theme-editor`, `sn-theme-import-dialog`, `sn-tree-panel`, `sn-tree-view`, `node-canvas`, `canvas-graph`, `panel-layout`, `source-viewer`, and `sn-media-host`.

## [0.3.0-alpha.68] - 2026-07-23

### Added

- Added `docs/xr-html-in-canvas.md` documenting the current-behavior contract of the experimental HTML-in-Canvas path in `symbiote-ui/xr`: the structured WebGL upload receipt, the same-canvas ownership gate, capability failure reporting, and the explicit semantic fallback expectation.

### Changed

- Prepared provider release metadata for the audited HTML-in-Canvas ownership behavior. No runtime behavior changes: the shared-canvas ownership gate, the `xr-html-canvas-upload-receipt-v1` structured upload receipt, and the 3/4-versus-6-argument `texElementImage2D` signature detection ship exactly as audited.
- `renderPanel` in webgl mode now has a documented receipt contract: every call returns a bounded receipt carrying `version` (`xr-html-canvas-upload-receipt-v1`), `panelId`, `mode`, `rendered`/`uploaded` status booleans, `canvasMatch`, optional `width`/`height`, `signature` (`current` or `flag-era`), and a machine-readable `reason` plus `errorName` on failure — never a thrown control-flow error for capability or ownership failures.
- Documented the same-canvas gate: a panel element must remain a direct child of the canvas that owns the WebGL context, otherwise the upload is skipped before the native call and the receipt reports `reason: 'canvas-mismatch'` (or `'missing-prepared-canvas'` / `'missing-context-canvas'`).
- Documented capability failure as data: missing APIs surface as `reason: 'unsupported'` or `'unsupported-signature'` receipts and diagnostics, and hosts are expected to render the declared semantic fallback (`dom-overlay` / provider material fallback) instead of treating failure as an exception.
- Documented that HTML-in-Canvas remains an experimental, flagged Chromium capability (origin trial, `CanvasDrawElement` flag, Chrome milestone range 148-150) and must never be the only rendering path.

## [0.3.0-alpha.67] - 2026-07-19

### Fixed

- The narrow `symbiote-ui/canvas/node-canvas` entrypoint now self-registers its internal `graph-node` dependency and re-exports `configureMaterialSymbols`, so composition-only hosts get fully upgraded graph nodes without importing the full UI bundle.
- A connected `node-canvas` now installs the system token cascade (`ensureSystemCascade`), so node card visuals (surface, border, radius, shadow) resolve on pages that never call `applyTheme`; the cascade stays visually inert on already-themed surfaces.

## [0.3.0-alpha.66] - 2026-07-18

### Added

- Added Node-safe sharing codec (`encodeCascadeThemeShare`, `decodeCascadeThemeShare`) and insert-only user preset store helpers (`insertCascadeThemeUserPreset`, `getCascadeThemeUserPreset`, `listCascadeThemeUserPresets`) to `symbiote-ui` root entrypoint.
- Added `<sn-theme-import-dialog>` (`CascadeThemeImportDialog`) component for browser hosts to preview, cancel, and apply shared theme tokens with zero-storage previews and rollback support.
- Added theme share actions and `share-label`/`shareLabel` properties to `cascade-theme-widget` and `cascade-theme-editor`, which dispatch a composed, bubbling `cascade-theme-share-request` event containing the detached theme state snapshot.

## [0.3.0-alpha.65] - 2026-07-18

### Fixed

- Kept compact composer parameters on the same action row at narrow widths.
- Preserved full native select hit areas and explicit accessible names when footer controls collapse to icon-only presentation.

## [0.3.0-alpha.64] - 2026-07-18

### Added

- Added `destructiveHint: true` under `annotations` on the descriptor for destructive action descriptors.
- Added a `bundle` option to `registerProductContextTools()` so products can register the exact executable descriptors already used to construct their adapter and consumer.

### Fixed

- Removed the unused legacy `createNativeToolDescriptor()` export now that
  registration uses canonical executable plain descriptors directly.
- Fixed `registerWebMcpTool` to register and return the same canonical plain executable descriptor passed by the product bundle, preserving exact descriptor identity before and after refresh.
- Fixed registration signal lifecycle using an internal `AbortController` that properly cleans up external listeners on all exits, supports idempotent unregistration, and handles undefined native disposers.
- Fixed native capability check to read active `modelContext` markers (`nativeActive` and `supportsNativeToolDescriptor`) directly, removing public options bag overrides.
- Fixed native options forwarding to pass exactly `signal` and `exposedTo` options to `registerTool`.
- Fixed product registration options resolver to correctly identify options bags containing `signal` or `exposedTo`.
- Fixed `createProductWebMcpBundle` to bind all allowed actions to their own executable plain descriptor closures, preserving action/descriptor pairing through filtering and refresh in-place, and forwarding out-of-band context arguments.
- Fixed tool validation to fail fast with tool/action identity before the first native registration, rolling back previous registrations on partial failure.
- Fixed runtime-context property publication to restore prior property state exactly and made producer refresh publication replacement atomic.

## [0.3.0-alpha.63] - 2026-07-17

- Keep cascade-theme control foregrounds above WCAG AA after browser RGB quantization.
- Updated the presenter projection contract to support idle cursor visibility, completed/motorActive states, validation priority, and completed residue coexistence.
- Preserve idle cursor visibility and endpoint position after travel is completed.
- Preserve completed stroke cursor and rest projection to keep completed ink/frame residue visible.
- Compute presenter projections first, then validate mutual exclusion conflicts on actual active motor phases (`ERR_MUTUALLY_EXCLUSIVE_LAYERS`), ensuring ordered active layer names.
- Allowed future layers and completed residue (including idle cursors) to coexist with active gestures.
- Sequence cursor travel before focus reveal and use the annotation projector as the sole drawing motor for live presenter actions.
- Publish the canonical caption presentation track v2 identifier consistently in live captions, media studio markup, and renderer diagnostics.
- Require explicit non-empty `cueId` values for live and tour captions, reject
  legacy `id`/`index` aliases, and preserve the canonical v2 identity through
  live, preview, and rendered caption consumers; update `symbiote-engine` to
  `0.3.0-alpha.13`.
- Status badges now keep a 12px minimum font size across standalone, default,
  dark, and cascade themes so compact state labels remain presentation-readable.
- Live captions now apply the canonical cue-level font size and line height
  chosen by the collision planner, so a narrowly adapted caption renders with
  the same readable typography in the browser and final ASS/MP4 output.

- Presenter focus frames now reveal from their initial drag point over the shared
  30 FPS clock and expose reveal/handle geometry to deterministic render proof.
  Handwritten markers use a slower, more legible high-opacity stroke in live and
  rendered playback. Compact ovals reserve enough perimeter for their animated
  marker nib and natural jitter without crossing protected target content.
- Added `applyPresenterTextSelection()` as a browser-only native text emphasis
  primitive for exact or whitespace-normalized quotes and explicit ranges across
  DOM text nodes, inputs, and textareas, with portable receipts, ambiguity
  failures, and deterministic clear/restore handles.
- Programmatic chat composer updates now resize and scroll the input to the
  newest text without stealing focus, while changed drafts and real typing
  refresh the workspace's existing background activity.
- Unified timed live-caption segmentation with rendered captions. Authored live
  speech now keeps exact text and word timing while using the same bounded
  five-word cue cadence, so large vertical captions remain readable instead of
  failing on a full spoken turn.
- Added synchronous `presentFocusFrame()` projection with separate cursor and
  frame modes, media-time-driven marching ants, and returned target/frame
  geometry so live capture and offline rendering share the same focus pixels.

### Added

- Added `LiveCaptionController` and `createLiveCaptionTrack` for the same
  engine-resolved caption profile and collision-aware placement contract in
  live presentations, Media Studio previews, and deterministic canvas renders;
  cue hooks now fire after DOM projection and support evidence-only capture
  without painting caption pixels. Resolved profile font weights now match ASS
  output, and cue hooks include measured line/container overflow evidence so
  clipped live text fails verification.
- Added a registry-derived provider conformance atlas covering every declared
  component event, component input, native HTML input type, and WebMCP tool
  input variant, with executable action, result, and reset receipts.

## [0.3.0-alpha.62] - 2026-07-15

### Changed

- Set the reusable Classic cascade default contrast to 100 across library
  defaults, ThemeFactory presets, static derived tokens, the theme catalog,
  documentation, and agent-facing theme references.
- Updated the default-provider category, type, and syntax HSL tokens derived
  from the Contrast 100 state.

## [0.3.0-alpha.61] - 2026-07-15

### Fixed

- Aligned `sn-media-host` teardown with the native delayed Symbiote lifecycle,
  preserving active providers across synchronous DOM reparenting while still
  releasing them after a terminal disconnect without public layout-move APIs.

## [0.3.0-alpha.60] - 2026-07-15

### Changed

- Preserved active media hosts across layout-managed reparenting, while making
  aborted moves and terminal disconnect/reconnect cycles teardown-safe.
- Resized PCB flow-diode bodies and their arrow cutouts to the final themed
  proportions while keeping SVG, Canvas, placement, and occlusion geometry aligned.
- Replaced the graph media activation glyph with an opaque themed play control
  whose triangle is a transparent mask cutout over the poster.
- Coalesced intersecting nested containment junctions within each source-port
  group while preserving independent branch semantics.
- Hid lower-priority connection markers when their projected footprint
  overlaps an unrelated focused route, without repeating collision work during
  Canvas viewport transforms.

## [0.3.0-alpha.59] - 2026-07-14

### Added

- Added deterministic PCB marker semantics for directed primary graph edges,
  with shared SVG/Canvas geometry for flow diodes, explicit gates, and derived
  containment junctions.

### Changed

- Fixed context-menu pointer handling across document realms and kept late or
  long menu content inside narrow viewports.
- Extended graph models, schemas, and provider metadata with connection kind,
  direction, and marker-role contracts.

## [0.3.0-alpha.58] - 2026-07-14

### Added
- Added mode-aware fixed aliases `--sn-chat-cell-base-alpha` and `--sn-chat-cell-alpha-span` for chat background independence.
- Added internal power-of-two level-of-detail (LOD) grid calculation for CanvasViewport.

### Changed
- Default cascade `Pattern` to 100 for library defaults and both variant reset presets.
- Fixed graph context menus to use viewport coordinates and remain inside the visible browser area.

### Added

- Added `destructiveHint: true` under `annotations` on the descriptor for destructive action descriptors.
- Added a `bundle` option to `registerProductContextTools()` so products can register the exact executable descriptors already used to construct their adapter and consumer.

### Fixed

- Fixed `registerWebMcpTool` to register and return the same canonical plain executable descriptor passed by the product bundle, preserving exact descriptor identity before and after refresh.
- Fixed registration signal lifecycle using an internal `AbortController` that properly cleans up external listeners on all exits, supports idempotent unregistration, and handles undefined native disposers.
- Fixed native capability check to read active `modelContext` markers (`nativeActive` and `supportsNativeToolDescriptor`) directly, removing public options bag overrides.
- Fixed native options forwarding to pass exactly `signal` and `exposedTo` options to `registerTool`.
- Fixed product registration options resolver to correctly identify options bags containing `signal` or `exposedTo`.
- Fixed `createProductWebMcpBundle` to bind all allowed actions to their own executable plain descriptor closures, preserving action/descriptor pairing through filtering and refresh in-place, and forwarding out-of-band context arguments.
- Fixed tool validation to fail fast with tool/action identity before the first native registration, rolling back previous registrations on partial failure.
- Fixed runtime-context property publication to restore prior property state exactly and made producer refresh publication replacement atomic.

## [0.3.0-alpha.57] - 2026-07-14

### Added

- Added the Node-safe `analyzeGraphLayout()` contract and
  `graph-layout-quality-v1` schema for deterministic node overlap,
  edge/node intersection, edge crossing, distance, viewport readability,
  parent locality, and translation-aligned stability diagnostics. The same
  read-only operation is agent-discoverable through `manifest.graphAnalysis`
  with canonical-ID and numeric-domain constraints, per-rule payload metadata,
  explicit non-zero-derived-value underflow reporting, exact coverage/budget
  accounting, and executable through `symbiote-ui layout-audit <snapshot.json>`.
- Added a Node-safe media descriptor contract (`normalizeMediaDescriptor`,
  `isMediaDescriptor`, `MEDIA_DESCRIPTOR_SCHEMA_ID`) exported from
  `symbiote-ui`/`symbiote-ui/graph`, plus `schemas/media-descriptor-v1.json` and
  a shared `media` definition in `graph-model-v1`/`graph-v1`. A node's
  `params.media` is normalized to `{ kind, poster, alt, fit, activation:
  { provider, ... }, targetIds }`; a missing `activation.provider` is rejected.
- Extended `graph-node` to render a lightweight poster plus a readable media-kind
  badge for activatable media, and to emit a bubbling, composed
  `sn-media-activate` intent (`detail: { descriptor, nodeId }`) on keyboard or
  pointer activation. The graph never mounts a player during render, pan, or zoom.
- Added a browser media provider registry (`registerMediaProvider`,
  `getMediaProvider`, `hasMediaProvider`, `listMediaProviders`,
  `unregisterMediaProvider`) with fixed provider keys and explicit
  `{ mount, unmount }` adapters, plus built-in `image` and privacy-hardened
  `youtube` adapters (`youtube-nocookie.com`, `loading=lazy`, minimal `allow`,
  sandboxed, `referrerpolicy=strict-origin-when-cross-origin`).
- Added the accessible `sn-media-host` Web Component (`symbiote-ui/ui`) that
  mounts exactly one active adapter on user activation, unmounts on descriptor
  replacement and disconnect, and degrades to poster plus external link on an
  unknown provider or adapter failure without throwing.
- Added a reusable canvas poster/badge path so `CanvasGraph` draws the same
  `node.params.media` poster (clipped to the node dot, `cover`/`contain` fit)
  and a media-kind badge, with lazy image caching and icon fallback and without
  mounting any player. New `symbiote-ui/ui` exports: `getCanvasGraphNodeMedia`,
  `CanvasGraphMediaImages`, `drawCanvasGraphNodeMedia`, `drawCanvasGraphImageFit`,
  `drawCanvasGraphMediaBadge`, and `CANVAS_MEDIA_IMAGE_STATUS`.
- Added a generic rendered-content slot seam to `code-block` and `source-viewer`.
  A safe standalone markdown directive `:::content-slot <key>` (constrained key
  charset `[A-Za-z0-9_-]`; malformed, quoted, raw-HTML, or extra-attribute
  payloads stay inert escaped text) emits a library-owned placeholder inside the
  rendered markdown body. `renderContentSlots(composer)` invokes
  `composer(hostElement, slotKey)` once for every rendered slot in document order
  and returns the composed host elements; `clearContentSlots()` drops the
  composer. Composition is binding-driven: a scoped `MutationObserver` on the
  innerHTML-bound `.cb-md` markdown root re-composes after each markdown
  replacement (surviving repeated content swaps on the same block) with no
  timer/rAF, no observer feedback loop, and no duplicate composition.
  `scrollToFragment(id, options)` still scrolls the rendered flow to an element by
  id (reduced-motion aware, no-op for a missing id). The seam carries no HTML
  strings or media/route concepts, so real article players live semantically
  between the markdown paragraphs while graph media nodes stay lightweight
  posters.
- Made `sn-media-host.activate()` readiness-safe: an activation requested before
  the provider stage/refs are ready is remembered as a single pending request and
  fulfilled from the Symbiote render lifecycle (`renderCallback`), not a timer.
  A descriptor replacement or disconnect cancels a stale pending request, so a
  rapid reselect never mounts the previous host late and exactly one current host
  activates.
- Added `lockRatio` split options to `LayoutTree.createSplit()` so hosts can
  preserve authored panel proportions while surrounding branches use responsive
  priority compression.
- Added versioned `CanvasGraph.getRenderSnapshot()` and
  `setRenderSnapshot()` contracts for atomic render continuation across
  deterministic workers, including full-precision layout, camera, focus,
  interaction, transition, pulse, group-orbit, and info-panel state.
- Added a shared elapsed-time frame clock for CanvasGraph easing and procedural
  motion, keeping animation speed stable when capture cadence changes.
- Added exact annotation path samples and a public geometry safety analyzer for
  deterministic presenter collision checks against protected targets, captions,
  controls, and cursor bounds; oval annotations now trace a compact external
  rounded perimeter, active drawing uses the marker nib's actual bounds, and
  live/offline hosts share the public annotation duration contract.
- Added public `CanvasGraph.getViewport()` and `setViewport()` camera contracts
  for clamped absolute live and deterministic viewport projection.
- Added ordered v3 interaction-cue planning through
  `createWebMcpTourTurnActionPlans`; presentation tools now consume cue bindings
  directly and preserve strict tool input schemas.
- Added exact `workspace-virtual-sequence-v1` projection, encoded playback and
  scrub proxy selection, sprite/audio/layer indexes, and affected-range lookups
  without importing the producer package.
- Added video-first Media Studio preview with `requestVideoFrameCallback`
  timeline hydration and a bounded WebCodecs precision decoder for scrub and
  frame-step windows; bitmap caching remains limited to sprites and thumbnails.
- Added synchronous, seed-driven `presentAnnotationFrame` projection to the
  presenter cursor so offline render workers can reproduce all marker and symbol
  gestures without wall-clock or prior-frame state.

### Fixed

- Media fallback links now accept only HTTP(S) and safely resolved relative
  URLs, preventing executable URL schemes from reaching browser navigation
  sinks.
- Added `scrollToTop(options)` to `code-block` and `source-viewer` so hosts can
  reset the owned article viewport during document navigation without querying
  component internals, while preserving reduced-motion and explicit scroll
  behavior.
- Media Studio preview now prefers an encoded playback proxy over cached bitmap
  frames, reports rVFC and secure WebCodecs capabilities honestly, and closes or
  cancels every decoder, frame, listener, and video-frame callback it owns.
- Narrow ChatComposer layouts now place footer and voice controls on stable
  rows without clipping or overflow, and the showcase host handles the distinct
  stream-stop event.
- Cascade theme primary action text now retains WCAG 4.5 contrast after browser
  color quantization.
- Manual viewport input now cancels competing focus-camera motion and defers
  virtualization until interaction settles, preventing repeated connection
  rebuilds during wheel and pan gestures.
- Medium graph LOD now preserves node bounds and connector anchors while hiding
  expensive visual details, avoiding ResizeObserver-driven connection refreshes.
- Focus-transition markers now share a stall-safe animation clock and use live
  connector endpoints without flattening the sampled route shape.
- `CanvasGraph.getRenderSnapshot()`/`setRenderSnapshot()` (snapshot v3) now use
  the visible graph projection for identity checks, reject unsettled layouts and
  semantically invalid animation state, stop stale layout workers on restore,
  and require an equivalent backing/CSS/DPR render surface for deterministic
  continuation.
- `registerWebMcpTool()` now forwards native registration options, including
  `AbortSignal` and origin exposure, to `document.modelContext.registerTool()`.

## [0.3.0-alpha.52] - 2026-07-10

### Added

- Added bounded, cancellation-aware Media Studio frame-sequence playback,
  caption overlays, and external-clock timeline controls for synchronized
  audio, seek, pause, and resume workflows.
- Added a Node-safe installable render clock for deterministic UI animation,
  plus decoded-byte-bounded LRU proxy-frame caching with explicit bitmap release.
- Added seekable CanvasGraph pulses through `pulseNode(..., { startTime })` and
  `clearPulses()` for deterministic offline frame projection.
- Added `CanvasGraph.setFrameDriver()` and `presentFrame()` for synchronous
  externally driven canvas presentation without a competing animation-frame loop.
- Added cascade theme variants (`modern`, `classic`) and project tab shape
  controls (`frame`, `ear`, `classic-ear`) so hosts can restore the older Agent
  Portal tab geometry without product-local CSS.
- Added an independent `tabRadius` cascade control and public active-tab color
  tokens, and removed the experimental tab-strip separator line.
- Added an independent `cellRadius` cascade control so animated `cell-bg` dot
  sizes are no longer coupled to UI corner radius.
- Added `createDialogueStage`, `playDialogueTimeline`, `buildAlternatingTimeline`,
  and `createDialoguePlayer` for multi-voice narrated tours — overlapping
  per-persona speechSynthesis, a cue-driven timeline, and a play/pause/seek
  transport controller; plus `sanitizeVoiceResponseText` now runs inside the
  dialogue stage so spoken text is markdown/symbol-free.
- Added `createPresenterCursor` and `playCursorScenario`
  (`symbiote-ui/chat/presenter-cursor.js`) — an animated arrow cursor that
  drag-selects any element with a marching-ants marquee and travels between
  checkpoints along a curved path (`moveTo`/`clear`/`dispose`, Node-safe at
  import), plus a player for agent-authored
  `{ steps: [{ target, holdMs?, gesture?, label? }] }` scenarios with a host
  `resolveTarget`, per-step `onStep`, configurable `defaultHoldMs`, and
  `AbortSignal` support; separate focus frames,
  handwritten freehand/underline/oval annotations, expanding click feedback,
  and exactly-once semantic activation on a deterministic 30 FPS projector.
- Added `actions` and `embed` custom-content message parts to `ChatMessageItem`
  and the message model: an `actions` part
  (`{ type: 'actions', actions: [{ id, label, icon, variant }] }`) renders inline
  action buttons and emits `chat-message-action` / `chat-workspace-action`
  `{ id, actionId, payload }`, while an `embed` part (`{ type: 'embed', key }`)
  renders a keyed slot so `ChatTranscript` emits `chat-transcript-embeds-ready` /
  `chat-workspace-embeds-ready` `{ embeds: [{ key, slot }] }` for hosts to mount
  and re-attach live widgets.

### Fixed

- Fixed cascade theme widget/editor slider rows staying stale or failing to
  apply range input after switching theme variants, and tuned the `classic`
  preset to sharp, no-outline chrome while keeping its lightness and chroma
  controls fully live.
- Added themed content insets for `sn-description-list` and `sn-scroll-area`,
  and centered collapsed `layout-sidebar` items so library-composed workspaces
  do not need local padding fixes.

## [0.3.0-alpha.50] - 2026-06-27

### Fixed

- Kept markdown table row hover backgrounds on the active theme background
  instead of using the dark overlay/backdrop token.

## [0.3.0-alpha.49] - 2026-06-27

### Fixed

- Aligned the canvas graph info panel background with the global canvas
  background and prevented dark fallback panels in light cascade themes.

## [0.3.0-alpha.48] - 2026-06-27

### Fixed

- Kept the full cascade theme editor controls in separate grid rows after the
  geometry register toggle was added, preventing overlap in narrow layout
  panels.

## [0.3.0-alpha.46] - 2026-06-20

### Changed

- Expanded `llms.txt` into a current agent-facing resource map aligned with
  the public README, docs, skills, schemas, and component catalog.
- Updated the `symbiote-engine` dependency to `0.3.0-alpha.12`.
- Aligned the public README and package description with the shared
  jsda-kit-style package presentation.
- Split long README reference material into focused docs for entry points,
  runtime UI construction, cascade theming, layout/spatial contracts, and
  integration boundaries.

### Fixed

- Included the CLI audit module in the published package so `symbiote-ui
  discover` works from installed npm bin shims.

## [0.3.0-alpha.44] - 2026-06-11

### Added

- Added product-neutral `VoiceController` error helpers for shared
  microphone-denied and unsupported wake-listening messages.

## [0.3.0-alpha.43] - 2026-06-11

### Added

- Added `radius` as a cascade theme parameter with WebMCP/schema coverage and
  `--sn-theme-radius-scale` token output.

### Fixed

- Kept cascade theme radius recipe overrides relative to the global radius
  scale instead of only density.
- Improved cascade theme button text selection so light recipe primary actions
  keep readable contrast.
- Updated browser smoke coverage for the current showcase video workspace route
  and valid presentation/table design-policy parameters.

## [0.3.0-alpha.23] - 2026-06-08

### Added

- Added reusable base controls and display primitives for rating, segmented
  selection, native selection controls, sliders, and tooltips.
- Expanded agent-facing component metadata, Custom Elements output, and
  discovery coverage for the broader component catalog.
- Added segmented browser smoke execution so visual/layout scenarios run as
  independent release gates.

### Changed

- Hardened reusable buttons, fields, list items, tables, menus, project tabs,
  cards, banners, metrics, empty states, and loading overlays with stronger
  state, ARIA, keyboard, and intent contracts.
- Synchronized package test execution through the suite runner and lock helper
  so browser and non-browser tests do not collide.

### Fixed

- Made browser smoke tests require Chrome for Testing, Chromium, or an explicit
  `CHROME_BIN` instead of silently launching the unsupported macOS Chrome app
  wrapper.
- Tightened CDP page readiness checks so browser tests only pass after the
  expected URL and document body are present.

## [0.3.0-alpha.22] - 2026-06-08

### Added

- Added `canvas-graph` multi-node focus via `fitNodes()`, `flyToNodes()`,
  and `focusNodes()`, including WebMCP/discovery metadata for
  `canvas_graph_focus_nodes`.
- Extended `createGraphViewModeController().focusNode()` with `flatNodeIds` so
  flat graph demos can fit several visible nodes without drilling into a parent
  group.
- Added a main-thread `ForceLayout` fallback so bundled hosts still render
  `canvas-graph` when the standalone worker file is not served.

### Fixed

- Kept flat graph selection emphasis scoped to the selected node by default so
  multi-node focus does not fan out repeated pulse waves across every fitted
  neighbor.
- Refreshed cached `canvas-graph` drawing colors on `cascade-theme-change` and
  root/component theme mutations so flat canvas nodes, edges, and backgrounds
  inherit the active cascade theme without host-local redraw hacks.

## [0.3.0-alpha.20] - 2026-06-08

### Changed

- Updated the `symbiote-engine` dependency to `0.3.0-alpha.11` so browser-safe video packs stay on the published browser runtime contract.

## [0.3.0-alpha.19] - 2026-06-08

### Changed

- Updated the `symbiote-engine` dependency to `0.3.0-alpha.10` for the browser-safe engine runtime entrypoint.

## [0.3.0-alpha.18] - 2026-06-08

### Added

- Added `node-canvas` multi-node focus via `flyToNodes()` and `focusNodes()`,
  including WebMCP/discovery metadata for `node_canvas_focus_nodes`.

## [0.3.0-alpha.17] - 2026-06-08

### Fixed

- Kept repeated `node-canvas` drag gestures continuous in flow-scroll layouts by
  updating native scroll state instead of viewport pan transform state.

## [0.3.0-alpha.16] - 2026-06-08

### Fixed

- Added cascade theme `--sn-grid-dot` and `--sn-grid-size` output so `node-canvas` background dots inherit from the provider theme and respond to the pattern control.

## [0.3.0-alpha.12] - 2026-06-06

### Added

- Added the reusable `cascade-theme-editor` browser module for layout-hosted cascade theme editing.
- Added copy parameters, reset defaults, and automatic `localStorage` persistence for cascade theme controls.
- Added `componentDescription` and agent-facing WebMCP context to component descriptors and discovery output.
- Added `createComponentToolDescriptor()` for explicit WebMCP tools with component context.
- Added the reusable browser `VoiceRuntime` package contract to packed output and `symbiote-ui/ui`.
- Added the public `symbiote-ui/canvas` entrypoint for graph, PCB routing, diagnostics, project graph, and HTML-in-canvas helpers.

### Changed

- Updated the cascade theme lab to show the editor as a layout panel instead of owning local toolbar controls.
- Hardened `VoiceRuntime` for Agent Portal host adapters with instance capability getters, callback hooks, media-recorder start, and blob-to-base64 conversion.
- Extended `withGlobalPanel()` to carry panel behavior and split behavior into generated layout trees.

## [0.3.0-alpha.11] - 2026-06-04

### Fixed

- Extended the cascade theme contract to write the public Symbiote theme aliases for the background, text, node, panel, and context-menu surfaces plus `--sn-button-bg` and `--sn-field-control-bg` (flat aliases since removed by the wave-3 rename sweep).
- Documented the alias coverage so downstream apps can apply `applyCascadeTheme()` once at the root instead of duplicating theme formulas or component-local theme setters.

## [0.3.0-alpha.10] - 2026-06-04

### Added

- Added a reusable cascade theme contract with `createCascadeTheme()` and `applyCascadeTheme()`.
- Exposed cascade theme controls and WebMCP metadata through provider discovery.

### Changed

- Updated the cascade theme lab to consume the library API instead of owning local theme formulas.

## [0.3.0-alpha.6] - 2026-06-03

### Changed

- Updated package metadata to point at the standalone `symbiote-ui` repository.
- Updated the `symbiote-engine` dependency to `0.3.0-alpha.6`.

## [0.3.0-alpha.5] - 2026-06-03

### Fixed

- Kept browser UI exports off the `symbiote-engine` barrel so browser bundlers do not pull Node-only engine modules into UI builds.

## [0.3.0-alpha.4] - 2026-06-03

### Added

- Split UI/provider ownership from the former `symbiote-node` monolith.
- Added `symbiote-ui/webmcp` for explicit WebMCP descriptors and registration helpers.
- Added `component-descriptor-v2` with SSR and WebMCP contract metadata.
- Added provider discovery through `symbiote-ui/discover` and the `symbiote-ui discover` CLI command.

### Changed

- UI/provider imports now belong under `symbiote-ui`.
- Runtime execution imports now belong under `symbiote-engine`.
- `symbiote-node` remains only as the terminal migration facade.

## [0.3.0-alpha.0] — 2026-04-18

### Fixed
- **Memory leak**: zombie `setTimeout` loops in SubgraphNode preview rendering — replaced with on-demand redraws
- **Memory leak**: event listener accumulation in `NodeCanvas.setEditor()` — added explicit unsubscribe on context switch
- **Memory leak**: incorrect `cancelAnimationFrame` cleanup for `setTimeout` IDs in `NodeViewManager.removeView()`
- **Layout overlap**: nodes measured as 4px height (DOM not ready) caused overlap — enforced minimum `nodeHeight` floor in `getSize()`
- **Inspector z-index**: panel header overlapped toolbar buttons — removed header, added toolbar-aware padding

### Added
- `Editor.removeAllListeners()` — clean teardown method for editor event system
- `computeTreeLayout()` — directory-hierarchy-aware tree layout with indent levels
- Shape primitives: `CircleShape`, `DiamondShape`, `PillShape`, `RectShape`
- PCB dark theme enhancements: improved node styling, copper trace connections

### Breaking
- `InspectorPanel` no longer renders a title header bar — consumers relying on `.insp-header` CSS should update

## [0.2.1] — 2026-04-13

- Initial open-source release
- Node graph editor with Symbiote.js web components
- Sugiyama-based auto layout (`computeAutoLayout`)
- PCB/Carbon theming system
- Inspector panel with resize handle
- Subgraph navigation (drill-down/drill-up)
- Execution engine with topological sorting
