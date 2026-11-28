import { css } from '@symbiotejs/symbiote';
import {
  themedScrollFadeBlockStyles,
  themedScrollFadeInlineStyles,
} from '../../themes/scroll-fade-styles.js';
import { themedScrollbarStyles } from '../../themes/scrollbar-styles.js';

export let styles = css`
  panel-layout {
    display: block;
    width: 100%;
    height: 100%;
    overflow: hidden;
    position: relative;
    font-family: var(--sn-font);
    ${themedScrollbarStyles}

    &[hidden] {
      display: none;
    }

    .layout-root {
      box-sizing: border-box;
      display: flex;
      width: 100%;
      height: 100%;
      padding: var(--sn-frame-gap, 0);
      background: var(--sn-layout-gap-bg);
    }

    &[edge-collapse][root-collapsed][root-collapse-dir='horizontal'][root-collapse-side='first'] .layout-root {
      padding-inline-start: 0;
    }

    &[edge-collapse][root-collapsed][root-collapse-dir='horizontal'][root-collapse-side='second'] .layout-root {
      padding-inline-end: 0;
    }

    &[edge-collapse][root-collapsed][root-collapse-dir='vertical'][root-collapse-side='first'] .layout-root {
      padding-block-start: 0;
    }

    &[edge-collapse][root-collapsed][root-collapse-dir='vertical'][root-collapse-side='second'] .layout-root {
      padding-block-end: 0;
    }

    &[scroll-inline-active] {
      overflow-x: auto;
      ${themedScrollFadeInlineStyles}

      > .layout-root {
        min-width: var(--sn-layout-overflow-inline-size, 960px);
      }
    }

    &[scroll-inline-active]:not([scroll-block-active]) {
      overflow-y: hidden;
    }

    &[scroll-block-active] {
      overflow-y: auto;
      ${themedScrollFadeBlockStyles}

      > .layout-root {
        min-height: var(--sn-layout-overflow-block-size, 720px);
      }
    }

    &[scroll-block-active]:not([scroll-inline-active]) {
      overflow-x: hidden;
    }

    &[scroll-inline-active][scroll-block-active] {
      overflow: auto;
      ${themedScrollFadeBlockStyles}

      > .layout-root {
        min-width: var(--sn-layout-overflow-inline-size, 960px);
        min-height: var(--sn-layout-overflow-block-size, 720px);
      }
    }

    &[responsive-active][responsive-mode='stack'] {
      .layout-root {
        display: block;
        height: auto;
        min-height: 100%;
      }

      layout-node[node-type='split'] {
        display: block;
        height: auto !important;
        min-height: 0;
        overflow: visible;
      }

      layout-node[node-type='split'] > .split-view {
        display: block;
        height: auto;
      }

      layout-node[node-type='split'] > .split-view > .split-first,
      layout-node[node-type='split'] > .split-view > .split-second {
        display: block;
        width: 100% !important;
        height: auto !important;
        min-height: var(--sn-layout-responsive-panel-min-block-size, 260px);
      }

      layout-node[node-type='split'] > .split-view > .split-resizer {
        display: none;
      }

      /* A declared drawer group keeps its native split and resizer inside the
         one primary mobile surface; only sibling dock panels become drawers. */
      layout-node[node-type='split'][mobile-dock='primary'] {
        position: absolute;
        inset: 0;
        display: block !important;
      }

      layout-node[node-type='split'][mobile-dock='primary'] > .split-view {
        display: flex !important;
        width: 100% !important;
        height: 100% !important;
        overflow: hidden;
      }

      layout-node[node-type='split'][mobile-dock='primary'] > .split-view > .split-first,
      layout-node[node-type='split'][mobile-dock='primary'] > .split-view > .split-second {
        display: flex !important;
        flex-direction: column;
        overflow: hidden;
      }

      layout-node[node-type='split'][mobile-dock='primary'] .split-resizer {
        display: block !important;
      }

      layout-node[node-type='split'][mobile-dock='primary'] layout-node[node-type='panel'] {
        position: relative;
        inset: auto;
        transform: none !important;
      }

      layout-node[node-type='panel'] {
        min-height: var(--sn-layout-responsive-panel-min-block-size, 260px);
      }
    }

    .layout-drawer-backdrop {
      display: none;
    }

    @scope (&) to (panel-layout) {
    &[drawer-mode-active] {
      --sn-layout-drawer-size: min(
        var(--sn-layout-drawer-inline-size, 86vw),
        var(--sn-layout-drawer-max-inline-size, 360px)
      );
      --sn-layout-drawer-rail-peek-distance: 20px;
      min-block-size: var(--sn-layout-drawer-min-block-size, inherit);
      overflow: hidden;

      .layout-root {
        position: absolute;
        inset: 0;
        min-block-size: inherit;
        overflow: hidden;
        background: var(--sn-sys-surface-sunken);
      }

      layout-node[node-type='split'],
      layout-node[node-type='split'] > .split-view,
      layout-node[node-type='split'] > .split-view > .split-first,
      layout-node[node-type='split'] > .split-view > .split-second {
        display: contents !important;
        width: auto !important;
        height: auto !important;
        min-width: 0;
        min-height: 0;
        flex: initial !important;
        overflow: visible;
      }

      layout-node[node-type='split'] > .split-view > .split-resizer {
        display: none;
      }

      /* A declared drawer group keeps its native split and resizer inside the
         one primary mobile surface; only sibling dock panels become drawers. */
      layout-node[node-type='split'][mobile-dock='primary'] {
        position: absolute;
        inset: 0;
        display: block !important;
      }

      layout-node[node-type='split'][mobile-dock='primary'] > .split-view {
        display: flex !important;
        width: 100% !important;
        height: 100% !important;
        overflow: hidden;
      }

      layout-node[node-type='split'][mobile-dock='primary'] > .split-view > .split-first {
        display: flex !important;
        flex: 1 1 0%;
        min-width: 0;
        min-height: 0;
        flex-direction: column;
        overflow: hidden;
      }

      layout-node[node-type='split'][mobile-dock='primary'] > .split-view > .split-second {
        display: flex !important;
        flex: 0 0 auto;
        flex-direction: column;
        overflow: hidden;
      }

      layout-node[node-type='split'][mobile-dock='primary'] .split-resizer {
        display: block !important;
      }

      layout-node[node-type='split'][mobile-dock='primary'] layout-node[node-type='panel'] {
        position: relative;
        inset: auto;
        transform: none !important;
      }

      /* Drawer group members render inline inside their group surface; the
         geometry is owned here, never by imperative inline styles. */
      layout-node[drawer-group-member] {
        position: relative;
        inset: auto;
        transform: none !important;
        flex: none;
      }


      /* The header sits flush with the panel edge, so a target centred on its
         controls still lost the part above the panel, and the drawer marks its
         own header padding !important. Naming the panel attribute gives this
         rule enough weight to reserve the room the target claims around a
         control, taken from the same theme tokens the target is built from. */
      layout-node[mobile-dock='start'][node-type='panel'][drawer-open] .panel-view > .panel-header,
      layout-node[mobile-dock='end'][node-type='panel'][drawer-open] .panel-view > .panel-header {
        /* Keep visible chrome on the same visual grid as the undocked header.
           Edge padding and the wider touch-target gap remain on the buttons;
           these compensations move only the painted labels/icons, leaving the
           non-overlapping press areas in their touch-safe positions. */
        --drawer-header-extra-start: 0px;
        --drawer-header-extra-end: 0px;
        --drawer-header-menu-offset: calc((var(--drawer-header-extra-end) - var(--drawer-header-extra-start)) / 2);
        --drawer-header-type-offset: calc(0px - var(--drawer-header-extra-start));
        block-size: auto !important;
        padding-block: max(
          var(--sn-layout-header-padding-block, 0px),
          calc(var(--sn-layout-header-button-hit-size, 44px) - var(--sn-layout-header-button-min-block-size, 24px)) / 2
        ) !important;
      }

      /* Reserve touch-target room on the screen edge of each drawer. The
         start dock grows inward from inline-start; the end dock grows inward
         from inline-end. Visible chrome is compensated above so this room does
         not move the header's visual alignment. */
      layout-node[mobile-dock='start'][node-type='panel'][drawer-open] .panel-view > .panel-header {
        --drawer-header-extra-start: max(
          0px,
          calc((var(--sn-layout-header-button-hit-size, 44px) - var(--sn-layout-header-button-min-inline-size, 24px)) / 2 - var(--sn-layout-header-padding-inline-start, 4px))
        );
        padding-inline-start: calc(var(--sn-layout-header-padding-inline-start, 4px) + var(--drawer-header-extra-start)) !important;
      }

      layout-node[mobile-dock='end'][node-type='panel'][drawer-open] .panel-view > .panel-header {
        --drawer-header-extra-end: max(
          0px,
          calc((var(--sn-layout-header-button-hit-size, 44px) - var(--sn-layout-header-button-min-inline-size, 24px)) / 2 - var(--sn-layout-header-padding-inline-end, 4px))
        );
        /* A drawer sits flush to the screen edge, so the outermost control
           could not grow outward. It gets the same room, inward. */
        padding-inline-end: calc(var(--sn-layout-header-padding-inline-end, 4px) + var(--drawer-header-extra-end)) !important;
      }

      layout-node[mobile-dock='start'][drawer-open] .panel-view > .panel-header .panel-menu-toggle,
      layout-node[mobile-dock='end'][drawer-open] .panel-view > .panel-header .panel-menu-toggle {
        inset-inline-start: var(--drawer-header-menu-offset, 0px);
      }

      layout-node[mobile-dock='start'][drawer-open] .panel-view > .panel-header .type-btn > :is(.panel-icon, .panel-title, .dropdown-arrow),
      layout-node[mobile-dock='end'][drawer-open] .panel-view > .panel-header .type-btn > :is(.panel-icon, .panel-title, .dropdown-arrow) {
        position: relative;
        inset-inline-start: var(--drawer-header-type-offset, 0px);
      }

      layout-node[mobile-dock='start'][drawer-open] .panel-actions,
      layout-node[mobile-dock='end'][drawer-open] .panel-actions {
        overflow: visible;
      }

      layout-node[mobile-dock='start'][drawer-open] .panel-header,
      layout-node[mobile-dock='end'][drawer-open] .panel-header {
        overflow: visible;
      }

      layout-node[mobile-dock='start'][drawer-open] .header-btn,
      layout-node[mobile-dock='end'][drawer-open] .header-btn {
        z-index: 1;
      }

      layout-node[mobile-dock='start'],
      layout-node[mobile-dock='end'] {
        /* Touch-sized toggle column for the drawer surfaces. The value comes
           from the theme scale (--sn-tree-toggle-touch-width, density-driven),
           not from a pixel written here. The fallback is that same touch column
           at the base density: a component token may not read the source-tier
           density token directly, so scaling stays the theme's job. */
        --sn-tree-toggle-width: var(--sn-tree-toggle-touch-width, 24px);

        /* A header control can only grow its pressable box into the space its
           neighbours leave, and the drawer header leaves --sn-layout-header-gap
           (2px by default). A theme asking for a 44px target therefore got a
           26px one, silently. This is the effective gap for the touch surface:
           the theme's own value, or the room the requested target needs,
           whichever is larger. It is read by BOTH the header layout and the
           hit-area clamp, so the two can never disagree, and it is defined
           once here rather than through a second sizing system. */
        --header-effective-gap: max(
          var(--sn-layout-header-gap, 2px),
          calc(var(--sn-layout-header-button-hit-size, 44px) - var(--sn-layout-header-button-min-block-size, 24px))
        );

        /* The action group clips its overflow so a crowded header cannot paint
           outside its column. On a touch surface that also clipped the grown
           hit box back to the painted height, which is why a 44px target still
           measured 25px. The target is transparent, so letting it pass the
           column edge changes what a tap can reach, never what is painted. */

        /* The header clips for the same reason, and it is the tighter of the
           two: at 31px tall it held the target at 29px even with the room
           available. The title keeps its own clip for the ellipsis, so nothing
           that was being hidden by the header needs it. */

        /* Panel content paints directly below the header and covered the lower
           half of the grown target, so a tap in that strip went to the content.
           Lifting the control above it is what lets the requested target be
           real; the strip it takes is the space the theme asked to reserve. */
      }

      /* Safe-area insets keep drawer CONTENT out of a notch or home indicator
         while the panel itself stays flush to the screen edge: the background
         is clipped to the padding box, so the surface still covers the inset.
         env() is 0 on devices without insets, which leaves every existing
         rendering untouched; a host that already pads its own content sets the
         token to 0px. */
      layout-node[node-type='panel'][mobile-dock='start'],
      layout-node[node-type='panel'][mobile-dock='end'] {
        --sn-layout-drawer-safe-area-block-end: env(safe-area-inset-bottom, 0px);
        --sn-layout-drawer-safe-area-inline-start: env(safe-area-inset-left, 0px);
        --sn-layout-drawer-safe-area-inline-end: env(safe-area-inset-right, 0px);
        padding-block-end: var(--sn-layout-drawer-safe-area-block-end, 0px);
      }

      layout-node[node-type='panel'][mobile-dock='start'] {
        padding-inline-start: var(--sn-layout-drawer-safe-area-inline-start, 0px);
      }

      layout-node[node-type='panel'][mobile-dock='end'] {
        padding-inline-end: var(--sn-layout-drawer-safe-area-inline-end, 0px);
      }

      layout-node[node-type='panel'] {
        position: absolute;
        inset-block: 0;
        box-sizing: border-box;
        background: var(--sn-layout-drawer-bg, var(--sn-sys-surface-panel));
        background-clip: padding-box;
        isolation: isolate;
        touch-action: pan-y;
        overscroll-behavior: contain;
        backface-visibility: hidden;
        -webkit-backface-visibility: hidden;
        transform: translate3d(var(--sn-layout-drawer-translate, 0), 0, 0);
        transition:
          transform var(--sn-layout-drawer-transition-duration, var(--sn-transition-normal, 180ms))
            var(--sn-layout-drawer-transition-easing, var(--sn-transition-easing, ease)),
          box-shadow var(--sn-layout-drawer-transition-duration, var(--sn-transition-normal, 180ms))
            var(--sn-layout-drawer-transition-easing, var(--sn-transition-easing, ease));

        .panel-content {
          overscroll-behavior: contain;
        }
      }

      layout-node .type-btn {
        display: none !important;
      }

      layout-node[mobile-dock='primary'] {
        inset: 0;
        z-index: var(--sn-layout-drawer-primary-z, 1);
        width: 100% !important;
        height: 100% !important;
        transform: none !important;
      }

      &[drawer-start-rail] layout-node[mobile-dock='primary'] {
        inset-inline-start: var(--sn-layout-collapsed-horizontal-size, 32px);
        width: auto !important;
      }

      &[drawer-end-rail] layout-node[mobile-dock='primary'] {
        inset-inline-end: var(--sn-layout-collapsed-horizontal-size, 32px);
        width: auto !important;
      }

      /* Single native END reserve: when the primary hosts a nested layout
        that owns its own collapsed END rails, the nested layout renders
        the one shared END column at the viewport edge; the outer primary
        stays full-bleed instead of reserving a second END column. */
      &[drawer-end-rail] layout-node[mobile-dock='primary']:has(panel-layout[drawer-end-rail]) {
        inset-inline-end: 0;
      }

      layout-node[mobile-dock='start'],
      layout-node[mobile-dock='end'] {
        z-index: var(--sn-layout-drawer-z, 3);
        inline-size: var(--sn-layout-drawer-size);
        width: var(--sn-layout-drawer-size) !important;
        min-inline-size: min(var(--sn-layout-drawer-size), 100%) !important;
        block-size: 100% !important;
        min-block-size: 100% !important;
        max-inline-size: calc(100% - var(--sn-layout-drawer-edge-size, 34px));
        border-color: var(--sn-layout-drawer-border, var(--sn-layout-border));
        box-shadow: none;
        contain: layout paint style;
        will-change: transform;
      }

      layout-node[drawer-expanded] {
        .panel-view {
          inline-size: 100% !important;
          block-size: 100% !important;
          display: flex !important;
          flex-direction: column !important;
          background: inherit;
          isolation: isolate;
        }

        &:not([drawer-primary]) .panel-header {
          box-sizing: border-box !important;
          display: grid !important;
          grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr) !important;
          align-items: center !important;
          inline-size: 100% !important;
          block-size: var(--sn-layout-header-block-size, calc(var(--sn-layout-header-min-height, 28px) + 3px)) !important;
          padding: var(--sn-layout-header-padding, 2px 4px) !important;
        }

        &:not([drawer-rail]) {
          .type-btn,
          .collapse-btn {
            display: none !important;
          }
        }

        .panel-content {
          display: block !important;
          flex: 1 1 auto !important;
          min-block-size: 0 !important;
          background: inherit;
        }
      }

      layout-node[drawer-rail][drawer-rail-collapsed] {
        inline-size: var(--sn-layout-collapsed-horizontal-size, 32px) !important;
        width: var(--sn-layout-collapsed-horizontal-size, 32px) !important;
        min-inline-size: var(--sn-layout-collapsed-horizontal-size, 32px) !important;
        max-inline-size: var(--sn-layout-collapsed-horizontal-size, 32px) !important;
        transform: translate3d(0, 0, 0) !important;
        cursor: ew-resize;
        user-select: none;

        .panel-view {
          inline-size: var(--sn-layout-collapsed-horizontal-size, 32px);
          width: var(--sn-layout-collapsed-horizontal-size, 32px);
          display: flex;
          flex-direction: column;
          block-size: 100%;
          height: 100%;
        }

        .panel-content,
        .panel-menu-drawer {
          display: none !important;
        }

        .panel-header {
          position: relative;
          display: flex;
          flex-direction: column;
          writing-mode: horizontal-tb;
          padding: 0;
          height: 100%;
          gap: 0;
          align-items: center;
          justify-content: var(--sn-layout-rail-header-justify, center);
          width: var(--sn-layout-collapsed-horizontal-size, 32px);
        }

        .collapse-btn {
          position: absolute;
          inset-inline: 0;
          inset-block-end: 2px;
          margin-inline: auto;
          z-index: 1;
        }

        .fullscreen-btn,
        .header-close-btn,
        .panel-menu-toggle,
        .dropdown-arrow,
        .panel-title,
        .header-spacer {
          display: none !important;
        }

        .type-btn {
          order: 1;
          position: relative;
          z-index: 1;
          display: flex !important;
          inline-size: 100%;
          block-size: var(--sn-layout-header-block-size, calc(var(--sn-layout-header-min-height, 28px) + 3px));
          min-block-size: var(--sn-layout-header-block-size, calc(var(--sn-layout-header-min-height, 28px) + 3px));
          justify-content: center;
          padding: var(--sn-layout-header-button-padding, 4px 6px);
          background: none;
          cursor: default;
          pointer-events: none;
          flex: 0 0 auto;

          .panel-icon {
            font-size: var(--sn-layout-header-icon-size, 16px);
          }
        }

        .panel-actions {
          order: 2;
          position: absolute;
          inset: 0;
          z-index: 0;
          display: block;
          align-items: center;
          justify-content: center;
          inline-size: 100%;
          block-size: 100%;
        }

        .collapse-btn {
          padding: var(--sn-layout-collapsed-horizontal-button-padding, 8px 4px);
          flex: 0 0 auto;
          display: flex;
          inline-size: 100%;
          block-size: 100%;
          min-block-size: 0;
          align-items: center;
          justify-content: center;
        }

        /* Collapsed native rail: the centered panel icon is the only
          visible glyph. The collapse chevron glyph is hidden, while the
          button keeps its full-rail hit-area, keyboard focus, aria and
          open/close behavior. */
        .collapse-btn > .material-symbols-outlined {
          visibility: hidden;
        }
      }

      /* Native R2 rails: no synthetic buttons. Same-side collapsed panels
        share one dock edge as equal vertical regions with a uniform gap.
        START stays inline-start, END stays inline-end. Native nodes are
        never display:none here; open/close/swipe/focus lifecycle is owned
        by layout-node drawer attributes. */
      &[drawer-mode-active] layout-node[drawer-rail][drawer-rail-collapsed] {
        /* Stacked-region gap follows the shared panel-separation baseline
          (split resizer thickness), never a hardcoded rail-only value. */
        --sn-layout-native-rail-gap: var(--sn-layout-rail-gap, var(--sn-layout-resizer-thickness, 2px));
        inset-block: auto;
        inset-block-start: calc(
          var(--sn-layout-rail-index, 0) * (100% - (var(--sn-layout-rail-count, 1) - 1) * var(--sn-layout-native-rail-gap)) / var(--sn-layout-rail-count, 1) +
          var(--sn-layout-rail-index, 0) * var(--sn-layout-native-rail-gap)
        );
        block-size: calc(
          (100% - (var(--sn-layout-rail-count, 1) - 1) * var(--sn-layout-native-rail-gap)) / var(--sn-layout-rail-count, 1)
        ) !important;
        height: calc(
          (100% - (var(--sn-layout-rail-count, 1) - 1) * var(--sn-layout-native-rail-gap)) / var(--sn-layout-rail-count, 1)
        ) !important;
        min-block-size: 0 !important;
      }

      layout-node[mobile-dock='start'] {
        inset-inline-start: 0;
        inset-inline-end: auto;
        --sn-layout-drawer-translate: -100%;
        transform: translate3d(var(--sn-layout-drawer-translate), 0, 0);
      }

      layout-node[mobile-dock='end'] {
        inset-inline-start: auto;
        inset-inline-end: 0;
        --sn-layout-drawer-translate: 100%;
        transform: translate3d(var(--sn-layout-drawer-translate), 0, 0);
      }

      layout-node[mobile-dock='start'][drawer-open],
      layout-node[mobile-dock='end'][drawer-open] {
        transform: translate3d(0, 0, 0);
        box-shadow: var(--sn-layout-drawer-shadow, var(--sn-shadow-xl));
      }

      layout-node[fullscreen] {
        inline-size: auto !important;
        block-size: auto !important;
        width: auto !important;
        height: auto !important;
        min-inline-size: 0 !important;
        min-block-size: 0 !important;
        max-inline-size: none !important;
        max-block-size: none !important;
        transform: none !important;
      }

      layout-node[drawer-dragging] {
        transition: none;
        will-change: transform;
      }

      .layout-drawer-backdrop {
        position: absolute;
        inset: 0;
        z-index: var(--sn-layout-drawer-backdrop-z, 2);
        display: none;
        padding: 0;
        border: 0;
        background: var(--sn-layout-drawer-backdrop-bg, transparent);
        backdrop-filter: var(--sn-layout-drawer-backdrop-filter, none);
      }

      &[drawer-start-open],
      &[drawer-end-open] {
        .layout-drawer-backdrop {
          display: block;
        }
      }

      &[drawer-dragging] {
        layout-node[mobile-dock='start'],
        layout-node[mobile-dock='end'] {
          transition: none;
        }
      }
    }

    &[drawer-mode-active][drawer-start-open] layout-node[mobile-dock='start'] {
      transform: translate3d(0, 0, 0);
      box-shadow: var(--sn-layout-drawer-shadow, var(--sn-shadow-xl));
    }

    &[drawer-mode-active][drawer-end-open] layout-node[mobile-dock='end'] {
      transform: translate3d(0, 0, 0);
      box-shadow: var(--sn-layout-drawer-shadow, var(--sn-shadow-xl));
    }

    &[fullscreen-active] {
      .layout-drawer-backdrop {
        display: none !important;
      }
    }

    @media (prefers-reduced-motion: reduce) {
      &[drawer-mode-active] {
        layout-node[node-type='panel'] {
          transition-duration: 0ms;
        }
      }
    }
    }

    /* Fullscreen tab bar */
    &[fullscreen-composition-active] [fullscreen-ancestor] {
      contain: none !important;
      container-type: normal !important;
      transform: none !important;
      will-change: auto !important;
      filter: none !important;
      backdrop-filter: none !important;
      perspective: none !important;
      overflow: visible !important;
    }

    .fullscreen-tab-bar {
      position: fixed;
      top: 0;
      left: 0;
      right: 0;
      height: var(--sn-fullscreen-tab-bar-height, 32px);
      background: var(--sn-fullscreen-tab-bar-bg, var(--sn-sys-surface));
      color: var(--sn-fullscreen-tab-bar-color, var(--sn-sys-on-surface));
      border-bottom: 1px solid var(--sn-fullscreen-tab-bar-border, transparent);
      display: flex;
      align-items: stretch;
      gap: 0;
      z-index: var(--sn-fullscreen-tab-bar-z, 30020);
      padding: 0;

      &[hidden] {
        display: none;
      }
    }

    .tab-list {
      display: flex;
      min-inline-size: 0;
      overflow-x: auto;
      overflow-y: hidden;
      scrollbar-width: none;
    }

  .mobile-panel-rail {
    display: none;
  }

  @media (max-width: 760px) {
    &[mobile-panel-rail-enabled] {
      display: block;
      overflow-x: auto !important;
      overflow-y: hidden !important;
      /* The row's panels arrive as the host mounts them, and a page layout
         contributes its slides inline-start of the dock's own panel. Chrome's
         scroll anchoring compensated for that insertion by pushing the row to
         its end, so a freshly opened page showed the last panel. The library
         keeps the current slide aligned itself, so the browser must not. */
      overflow-anchor: none;
      overscroll-behavior-inline: contain;
      overscroll-behavior-block: none;
      scroll-snap-type: inline mandatory;
      scroll-padding-inline: 0;
      touch-action: pan-x pan-y pinch-zoom;

      > .layout-root {
        display: flex;
        width: calc(var(--sn-mobile-panel-rail-slide-size, 100%) * var(--sn-mobile-panel-rail-count, 1));
        min-width: 100%;
        height: 100%;
        min-height: 0;
        padding: 0;
        background: transparent;
      }

      layout-node[mobile-panel-rail-excluded][node-type='panel'] {
        display: none !important;
      }

      layout-node[mobile-panel-rail-item][node-type='panel'] {
        box-sizing: border-box;
        display: flex !important;
        touch-action: pan-x pan-y pinch-zoom;
        position: absolute !important;
        inset-block: 0 !important;
        inset-inline-start: calc(var(--sn-mobile-panel-rail-index, 0) * var(--sn-mobile-panel-rail-slide-size, 100%)) !important;
        flex: none !important;
        width: var(--sn-mobile-panel-rail-slide-size, 100%) !important;
        min-width: 0 !important;
        max-width: none !important;
        height: 100% !important;
        min-height: 0 !important;
        max-height: none !important;
        transform: none !important;
        scroll-snap-align: start;
        scroll-snap-stop: always;
      }

      layout-node[node-type='panel'][mobile-panel-container] {
        display: contents !important;
      }

      layout-node[mobile-panel-rail-item][node-type='panel'][collapsed] {
        flex: 0 0 var(--sn-mobile-panel-rail-slide-size, 100%) !important;
        width: var(--sn-mobile-panel-rail-slide-size, 100%) !important;
        height: 100% !important;

        > .panel-view > .panel-header {
          display: grid !important;
          width: 100% !important;
          height: auto !important;
          min-height: var(--sn-layout-header-block-size, 31px) !important;
          max-height: none !important;
        }

        > .panel-view > .panel-content {
          display: flex !important;
          width: 100% !important;
          height: auto !important;
          min-height: 0 !important;
        }
      }

      layout-node[mobile-panel-rail-item][node-type='panel']:not([mobile-panel-container]) > .panel-view {
        width: 100% !important;
        height: 100% !important;
        min-width: 0;
        min-height: 0;
      }

      layout-node[mobile-panel-rail-item][node-type='panel']:not([mobile-panel-container]) > .panel-view > .panel-content {
        display: flex !important;
        min-width: 0;
        min-height: 0;
      }

      .layout-drawer-backdrop {
        display: none !important;
      }
    }

    &[mobile-panel-rail-child] {
      display: block !important;
      position: static !important;
      width: 0 !important;
      height: 0 !important;
      overflow: visible !important;

      > .layout-root {
        display: contents !important;
        width: 0 !important;
        height: 0 !important;
        padding: 0 !important;
        background: transparent;
      }

      layout-node[mobile-panel-rail-excluded][node-type='panel'] {
        display: none !important;
      }

      layout-node[mobile-panel-rail-item][node-type='panel'] {
        box-sizing: border-box;
        display: flex !important;
        touch-action: pan-x pan-y pinch-zoom;
        position: absolute !important;
        inset-block: 0 !important;
        inset-inline-start: calc(var(--sn-mobile-panel-rail-index, 0) * var(--sn-mobile-panel-rail-slide-size, 100%)) !important;
        flex: none !important;
        width: var(--sn-mobile-panel-rail-slide-size, 100%) !important;
        min-width: 0 !important;
        max-width: none !important;
        height: 100% !important;
        min-height: 0 !important;
        max-height: none !important;
        scroll-snap-align: start;
        scroll-snap-stop: always;
      }

      .layout-drawer-backdrop {
        display: none !important;
      }
    }

    /* A rail slide is a touch surface in the same way a drawer is: the panel
       fills the viewport and a thumb hits its header controls. Those guarantees
       were built for the drawer projection, so the rail asks for the identical
       values from the same theme tokens instead of shipping a smaller target. */
    &[mobile-panel-rail-enabled],
    &[mobile-panel-rail-child] {
      layout-node[mobile-panel-rail-item][node-type='panel'] {
        --sn-tree-toggle-width: var(--sn-tree-toggle-touch-width, 24px);

        /* A pressable box may only grow into the gap the header actually lays
           its controls out with. On the desktop grid that gap is 2px, so a 44px
           request degraded to 26px silently; a touch surface widens it to the
           room the requested target needs. */
        --header-effective-gap: max(
          var(--sn-layout-header-gap, 2px),
          calc(var(--sn-layout-header-button-hit-size, 44px) - var(--sn-layout-header-button-min-block-size, 24px))
        );

        > .panel-view > .panel-header,
        > .panel-view > .panel-header .panel-actions {
          overflow: visible;
        }

        /* Panel content paints below the header and covers the lower half of a
           grown target; the target itself is transparent, so this changes what
           a tap can reach, never what is painted. */
        .header-btn {
          z-index: 1;
        }
      }

      /* A panel inside the row owns its vertical scroll, but a component that
         contains overscroll on BOTH axes also swallowed the inline swipe: from
         the Details panel a thumb could not get back to Portfolio, because the
         code block's scroller consumed the gesture at its own edge instead of
         handing it to the row. Inline chaining is what the row is for; the
         block-axis containment a component still needs is left alone. */
      layout-node[mobile-panel-rail-item] * {
        overscroll-behavior-inline: auto;
      }
    }
  }

    .fullscreen-tab {
      display: flex;
      flex: 0 0 auto;
      align-items: center;
      gap: var(--sn-fullscreen-tab-gap, 6px);
      padding: var(--sn-fullscreen-tab-padding, 0 12px);
      height: var(--sn-fullscreen-tab-height, 32px);
      border: none;
      border-left: none;
      border-right: none;
      background: var(--sn-fullscreen-tab-bg, transparent);
      color: var(--sn-fullscreen-tab-color, var(--sn-sys-on-surface-dim));
      cursor: pointer;
      font-size: var(--sn-fullscreen-tab-size, 12px);
      font-family: inherit;
      transition:
        background var(--sn-transition-fast) var(--sn-transition-easing),
        color var(--sn-transition-fast) var(--sn-transition-easing);

      .material-symbols-outlined {
        font-size: var(--sn-fullscreen-tab-icon-size, 16px);
      }

      &:hover {
        background: color-mix(in oklch, var(--sn-sys-accent) var(--sn-sys-state-hover-mix), var(--sn-fullscreen-tab-hover-bg, var(--sn-node-header-bg)));
        color: var(--sn-fullscreen-tab-hover-color, var(--sn-sys-on-surface));
      }

      &[active] {
        height: var(--sn-fullscreen-tab-active-height, 33px);
        margin-bottom: var(--sn-step-0, -1px);
        position: relative;
        z-index: 1;
        background: var(--sn-fullscreen-tab-active-bg, var(--sn-node-header-bg));
        color: var(--sn-fullscreen-tab-active-color, var(--sn-sys-on-surface));
        border-left: 1px solid var(--sn-fullscreen-tab-border, var(--sn-layout-border));
        border-right: 1px solid var(--sn-fullscreen-tab-border, var(--sn-layout-border));
      }
    }

    .tab-filler {
      flex: 1;
      height: var(--sn-fullscreen-tab-bar-height, 32px);
      background: var(--sn-fullscreen-tab-bar-bg, var(--sn-sys-surface));
    }
  }
`;
