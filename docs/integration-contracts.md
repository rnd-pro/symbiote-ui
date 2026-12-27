# Integration Contracts

## Searchable selection

Use `sn-combobox` with option children for a searchable list. The arrow opens
the list and focuses the input in one action. Reopening a selected value shows
all options. Typing filters them. Escape dismisses without changing the value.
Listen for `sn-combobox-change` to commit a selection. Set `disabled` during
loading and explain missing data next to the field. For a large discrete domain,
provide common choices as options and set `resolveOption(query)` to return
a validated `{ value, label }` with string fields or `null`. It must accept both
the typed query and its canonical value. The same selection events apply.
Replacing options while open refreshes the list without dropping the query.

## Accordion content

Place controls inside `sn-accordion-item` before mounting it. The item projects
its children into the native details region and retains their identity and
unsaved values as it opens and closes.

## Live state

Use `createStateSync().ingest(frame)` when the host owns the transport. Submit a snapshot with
`{ method: 'snapshot', params: { epoch, v, state } }`, then versioned patches with
`{ method: 'patch', params: { epoch, base, v, ops } }`. A successful batch returns `applied` and
notifies each affected top-level subscriber once. Read the current value again after notification.
An incompatible path or version gap leaves the mirror untouched and returns `gap`. Request a new
snapshot before continuing. The built-in socket handles this recovery automatically.

## Live canvas updates

Call `canvasGraph.setGraphModel(model)` for the initial model and for changes to nodes, edges, groups or geometry.
Pass `{ reuseNodes: true }` as the second argument for a replacement in the same graph. Nodes with matching IDs
keep their object identity and receive the new model's fields. The active selection survives if it remains visible.
For small networks, set `<canvas-graph show-labels>` to keep labels visible under dots at a constant font size through zoom. Dense graphs default to labels on interaction.

Use `canvasGraph.patchGraphNodes([{ id: 'step-1', state: { status: 'done' }, label: 'Complete' }])`
to update existing nodes in place. The patch keeps node identity, the current group, positions, selection and camera.
Each supplied field replaces its previous value. Supported fields are `label`, `state`, `params`, `metadata`,
`description`, `color`, `design`, `exports` and `icon`. An unknown node ID or unsupported field rejects the whole
batch and returns `false`. Successful updates return `true` and schedule a redraw without restarting the layout.

## WebMCP

Component metadata uses `component-descriptor-v2` with bounded agent-facing contracts:

- `componentDescription` gives agents a stable explanation of what the component represents in the current UI contract.
- `agent.semanticRole`, `agent.usage`, `agent.dataOwnership`, and `agent.webmcp` describe when to use a component, who owns its data, and which explicit tools exist.
- `contract.ssr.mode` classifies SSR safety as `node-safe`, `ssr-entry-safe`, `jsda-ssr-renderable`, `hydrate-only`, or `client-only`.
- `contract.webmcp.tools[]` documents explicit tool descriptors with `name`, `description`, `inputSchema`, `annotations`, visibility, and permission hints.
- WebMCP exposure is explicit-first. The package does not enable global `Symbiote.mcpToolMode` by default.

Use `listAgentComponentDescriptions()` from `symbiote-ui/manifest` or
`symbiote-ui discover` when an agent needs to understand which component is
which before composing a layout or choosing a tool.

`symbiote-ui/webmcp` also exposes `createComponentToolDescriptor(component,
tool)`, which appends the component context to explicit tool descriptions while
preserving the typed `ToolDescriptor` shape.

The RND-PRO overview of Symbiote WebMCP support is:

https://rnd-pro.com/pulse/symbiote-webmcp-support/

The upstream Symbiote WebMCP reference is:

https://github.com/symbiotejs/symbiote.js/blob/webmcp/docs/webmcp.md

## JSDA SSR

Hosts that use JSDA SSR should provide their own SSR runtime and DOM adapter:

```js
import { parseHTML } from 'linkedom';
import 'symbiote-ui/ui';
```

`jsda-ssr-renderable` components are expected to import safely in a JSDA SSR fixture with `ssr.enabled`, `ssr.imports`, `linkedom`, and Web Component SSR enabled by the host.

## Graph Media

Graph nodes carry an optional normalized media descriptor on `params.media`:

```js
{ kind, poster, alt, fit, activation: { provider, ...providerData }, targetIds }
```

The Node-safe `symbiote-ui`/`symbiote-ui/graph` entrypoint exports
`normalizeMediaDescriptor(raw)` and `isMediaDescriptor(value)` and validates the
shape against `schemas/media-descriptor-v1.json` (also inlined as the shared
`media` definition in `graph-model-v1` and `graph-v1`). A well-formed descriptor
is normalized; a missing `activation.provider` is rejected.

Presentation and activation are split so the graph stays cheap:

- `graph-node` renders only a lightweight poster (`alt`/`fit`) plus a themed,
  solid play affordance with a transparent cutout. It never mounts an iframe or
  player during render, pan, or zoom. Activating the poster (pointer or keyboard,
  via a native `<button>`)
  emits a bubbling, composed `sn-media-activate` event with
  `detail: { descriptor, nodeId }`.
- The browser `sn-media-host` component (`symbiote-ui/ui`) consumes a descriptor
  and mounts exactly one provider adapter on explicit user activation. Setting a
  new descriptor, deselection, or terminal disconnection unmounts it. An unknown
  provider or an adapter failure degrades to a poster plus an external link without
  throwing. Fallback navigation accepts only HTTP(S) or safely resolved relative
  URLs; executable schemes are omitted. `activate()` is readiness-safe: a
  request made before the provider
  stage is ready is remembered as a single pending activation and fulfilled from
  the Symbiote render lifecycle (not a timer), and a descriptor replacement or
  disconnect cancels a stale pending request so a rapid reselect never mounts the
  previous host late. To survive temporary layout reparents, it implements
  `suspendLayout({ reason })` and `resumeLayout()`; if suspended with the
  reason `layout-move`, the subsequent disconnection is treated as a move rather
  than a terminal removal, preserving the active adapter and mounted DOM stage
  across the transition. `resumeLayout()` performs terminal teardown when the
  move ends without reconnecting. A later ordinary reconnect returns to the
  poster state with its activation listeners restored.

The same descriptor drives the canvas render path. `CanvasGraph` draws a poster
clipped to the node dot plus a media-kind badge directly from
`node.params.media`, using the reusable `canvas-graph-media` helpers
(`getCanvasGraphNodeMedia`, `CanvasGraphMediaImages`, `drawCanvasGraphNodeMedia`,
`drawCanvasGraphImageFit`, `drawCanvasGraphMediaBadge`, exported from
`symbiote-ui/ui`). Poster images are lazily cached and drawn with `cover`/
`contain` fit; a node with no ready poster falls back to its icon. The canvas
never mounts a player during render, pan, or zoom — activation stays the
existing graph selection intent, so consumers do not need a product-local
canvas drawing fork.

`CanvasGraph.activateNode(nodeId, { transition = false, marker = false } = {})`
reflects activation state without changing or targeting the viewport. Its defaults
skip transition markers, it returns `false` for a missing or unknown id, and it is
idempotent for an already-active node. Hosts that own a scroll or visibility policy
can use this method without calling private graph internals or camera-moving focus APIs.

Provider adapters use fixed keys and an explicit `{ mount, unmount }` contract,
registered through `registerMediaProvider` / `getMediaProvider` /
`hasMediaProvider` / `listMediaProviders`. `symbiote-ui` ships built-in `image`
and privacy-hardened `youtube` adapters (`youtube-nocookie.com`, user activation
only, `loading=lazy`, minimal `allow`, sandboxed, and
`referrerpolicy=strict-origin-when-cross-origin`). Consumers register additional
fixed-key adapters (for example an IMS player) without forking the host.

## Rendered Content Slots

`code-block` (and `source-viewer`, which forwards to its nested `code-block`)
exposes a generic seam for mounting host-owned content at semantic positions
inside a rendered markdown body. It carries no HTML strings and no media, route,
or product concepts — the host owns what gets mounted and where selection leads.

Authors place a safe standalone directive between the relevant paragraphs of the
markdown source:

```markdown
The lesson introduces the player below.

:::content-slot lesson-intro

The next section explains the controls.
```

The directive `:::content-slot <key>` renders a library-owned placeholder in
document order. The key charset is constrained to `[A-Za-z0-9_-]`; any line with
a quoted, angle-bracketed, spaced, or extra-attribute payload does not match and
stays inert escaped text. There is no raw-HTML support. `renderMarkdown()` stays
pure and DOM-free, so the directive parses identically on the server.

```js
const hosts = codeBlock.renderContentSlots((hostElement, slotKey, { scrollRoot }) => {
  // mount host-owned content for slotKey; scrollRoot is the owned scroll viewport
  hostElement.append(myElement);
});
codeBlock.scrollToTop({ behavior: 'auto' });
codeBlock.scrollToFragment('lesson-intro', { behavior: 'smooth' });
codeBlock.clearContentSlots();
```

- `renderContentSlots(composer)` registers `composer(hostElement, slotKey, { scrollRoot })` and
  invokes it once for every rendered slot placeholder in document order, returning
  the array of composed host elements. `slotKey` is the directive key; each
  `hostElement` is the placeholder (`.cb-content-slot[data-content-slot]`) inside
  the markdown body. `scrollRoot` is the code-block-owned scroll viewport element,
  so hosts do not query the internal scroll selector. The composer is stored and
  re-run after every subsequent
  markdown render. Composition is binding-driven: a scoped `MutationObserver`
  watches direct child replacement on the innerHTML-bound `.cb-md` markdown root
  (never slot descendants), so recomposition follows the markdown replacement with
  no timer/rAF, no observer feedback loop, and no duplicate composition, and it
  survives repeated content swaps on the same block.
- `clearContentSlots()` drops the composer and disconnects the observer; composed
  content disappears naturally when the next markdown replacement removes its
  slots.
- `SourceViewer.showFile({ raw, renderedRaw, lang: 'md' })` may keep a clean
  source document in `raw` while using slot directives only in `renderedRaw`.
- `scrollToTop(options = {})` resets the owned viewport to `top: 0, left: 0`,
  honors an explicit `behavior`, and uses the same reduced-motion default as
  fragment scrolling.
- `scrollToFragment(id, options = {})` scrolls the internal viewport to a
  rendered-flow element by `id`. It is a no-op for a missing or invalid id, honors
  an explicit `behavior`, and defaults to `auto` when `prefers-reduced-motion`
  matches, otherwise `smooth`.

This is the counterpart to Graph Media: a graph media node stays a lightweight
poster, and selecting it navigates to the article whose normal markdown scroll
flow hosts the real player mounted through the slot the author placed between the
relevant paragraphs. Route, hash, and media policy stay with the host;
`symbiote-ui` owns only the generic slot point and the readiness-safe host.

## CodeBlock Presentation Chrome

`code-block` delivers a stable public presentation contract for documentation layouts.

### Attributes
- `copyable` (boolean): If present, displays a copy code affordance in the toolbar.
- `language-label` (string): If set, displays a language label in the toolbar.
- `line-numbers="show|hide"` (default `"show"`): If set to `"hide"`, suppresses the line number gutter.
- `frameless` (boolean): If present, guarantees no nested `<pre>` borders, background colors, or border radii, so the code block blends into parent containers.

### Methods
- `setPresentation(options = {})`: Batch updates presentation settings. Options include:
  - `copyable` (boolean)
  - `languageLabel` (string)
  - `lineNumbers` (`"show" | "hide"`)
  - `frameless` (boolean)
- `copyContent()`: Triggers a direct write of the code block's text contents to the modern system Clipboard API. Returns a Promise resolving to `true` (success) or `false` (rejection).

### Events
- `code-block-copy`: Emitted on copy execution. Bubbles and is composed. The event `detail` contract contains:
  - `success` (boolean): Whether the clipboard write succeeded.
  - `content` (string): The text payload attempted.
  - `error` (Error|undefined): The rejection reason if the write failed.

## Connection and PCB Markers

Edges use `kind`, `direction` (`none`, `forward`, `reverse`, `both`), and
`design.marker.role` (`none`, `flow`, `gate`) to declare marker semantics.

- `flow` is a trace-colored rectangle with a graph-background arrow cutout. It
  appears only on directed primary edges and uses the longest safe routed segment.
- `gate` is an explicit square on a directed primary edge. The library never
  infers it from layout or assigns it randomly.
- Containment, reference, association, secondary, and non-directional edges have
  no edge-local marker.
- Circular junctions are derived from real containment branches. Routes must
  share the same `(from, out)` connector and a common trunk before splitting;
  authoring `design.marker.role: junction` on an edge has no effect. Nested or
  equal junction candidates within the same group are coalesced using a spatial
  hash when their circles intersect, while non-nested overlapping junctions
  remain distinct.

`projectConnectionMarkerGeometry()` is the shared geometry projection for SVG
and Canvas renderers. The animated focus-transition ball remains independent of
the marker lifecycle.

- Connection markers are hidden when their rendered footprint intersects an
  unrelated, higher-priority focused route. Owner routes are always exempt.
- Priority is selected, active, then ordinary or dimmed. Equal-priority
  markers remain visible.
- SVG uses the focused path's rendered width and toggles
  `data-collision-hidden`. Canvas uses its focused trace width and caches the
  result until graph geometry or selection changes; viewport-only transforms
  do not repeat collision detection.

## Timeline Clip Authoring

`sn-timeline-editor` renders host-owned timeline data and exposes an accessible
semantic hit layer above its canvas-backed clips. A primary pointer drag uses
pointer capture and renders only an ephemeral preview. It preserves the clip
duration, clamps the preview to the timeline bounds, and projects integer frame
positions. Clips with `generated: true` or `editable: false` remain visible and
selectable but cannot be dragged.

A successful pointerup emits exactly one bubbling, composed, and cancelable
`clip-move` event:

```js
{
  clipId,
  trackId,
  start,
  end,
  previousStart,
  previousEnd,
  deltaFrames,
  fps,
  source: 'pointer',
  phase: 'commit',
}
```

The component never writes the new range into the supplied clip. The host owns
validation and persistence and applies the intent only when appropriate. A
pointer cancellation, lost capture, disconnection, or timeline rehydration
restores the original visual range and emits no `clip-move`. The compatibility
click following a committed drag is suppressed so it cannot also select or seek.

`hydrateMediaStudioTimelinePanel(root, options)` accepts an optional
`onClipMove(detail, event)` callback alongside playhead and transport callbacks.
Its additive result retains the normalized timeline data fields and exposes
`{ host, data, ready, error, dispose }`. Rehydrating the same editor disposes the
previous binding first; `dispose()` removes every listener and prevents a pending
lazy import from applying data later. Product concepts such as speech anchors,
project hashes, schedule dependencies, or persistence policy do not cross this
library seam.

## Package Boundary

`symbiote-ui` owns Web Components, UI/layout primitives, manifests, schemas, rules, tokens, themes, locale helpers, provider-facing graph metadata, WebMCP metadata, and `custom-elements.json`.

Runtime workflow execution, persistence, server commands, handler packs, and process lifecycle belong in `symbiote-engine`.

## Candlesticks on a shared canvas

Import `drawCandlesticks` from `symbiote-ui/display/candlesticks` for OHLC
data sharing a canvas with host overlays. Pass a 2D context, numeric bars
with open, high, low, close and optional volume, and an options object with
`x(index)`, `y(price)`, positive body width in pixels, rising and falling
colors. Optional `volume: { top, height, max }` draws a second series in
the same horizontal scale. Invalid bars leave gaps. The host supplies
the viewport, price scale and any additional annotations.

A native `sn-select` reads its option children and keeps its internal form
control out of the source list when the element is reconnected.

For streaming views, pass unique stable IDs to EventFeed and ProjectTabs. DataTable retains ordinary rows with unique nonempty IDs and unchanged cells during setData updates. Expanded detail rows use the full renderer. Combobox retains options by unique value during an open-list refresh without moving the list to the first option.
Drawer projects the original content nodes into its panel body and moves them with the overlay. Read the control references before opening or use the drawer panel while open.
