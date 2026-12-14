import { html } from '@symbiotejs/symbiote';
import {
  cascadeThemeActionButton,
  cascadeThemeModeControls,
  cascadeThemeTabShapeControls,
  cascadeThemeTargetControls,
  cascadeThemeVariantControls,
} from '../CascadeThemeControls.tpl.js';

export default html`
  <button
    ref="trigger"
    class="ctw-trigger shell-action"
    type="button"
    aria-haspopup="dialog"
    ${{
      onclick: 'onToggle',
      '@aria-expanded': 'ariaExpanded',
      '@active': 'isOpen',
      title: '@controls-label',
    }}
  >
    <span class="material-symbols-outlined" aria-hidden="true">palette</span>
    <span class="ctw-trigger-label" ${{ textContent: '@theme-label' }}></span>
  </button>
  <section
    ref="popover"
    class="ctw-popover"
    role="dialog"
    ${{ '@hidden': '!isOpen', '@aria-label': '@controls-label' }}
  >
    <header class="ctw-header">
      <strong ${{ textContent: '@theme-label' }}></strong>
      <div class="ctw-header-actions">
        ${cascadeThemeActionButton({ action: 'copy', icon: 'content_copy', label: 'copy-label', onClick: 'onCopy' })}
        <button
          ref="shareAction"
          type="button"
          data-action="share"
          ${{ onclick: 'onShare', title: 'shareLabel', '@aria-label': 'shareLabel' }}
        >
          <span class="material-symbols-outlined" aria-hidden="true">share</span>
        </button>
        ${cascadeThemeActionButton({ action: 'reset', icon: 'restart_alt', label: 'reset-label', onClick: 'onReset' })}
        ${cascadeThemeActionButton({ action: 'open-full', icon: 'open_in_full', label: 'open-full-label', onClick: 'onOpenFull' })}
        ${cascadeThemeActionButton({ action: 'close', icon: 'close', label: 'close-label', onClick: 'onClose' })}
      </div>
    </header>
    ${cascadeThemeTargetControls({
      className: 'ctw-targets',
      listClassName: 'ctw-target-list',
      targetClassName: 'ctw-target',
      labelClassName: 'ctw-target-label',
    })}
    ${cascadeThemeModeControls({ className: 'ctw-mode', darkPressed: 'modeDarkActive', lightPressed: 'modeLightActive' })}
    ${cascadeThemeVariantControls({ defaultPressed: 'variantDefaultActive', className: 'ctw-mode ctw-variant', modernPressed: 'variantModernActive', classicPressed: 'variantClassicActive' })}
    ${cascadeThemeTabShapeControls({
      className: 'ctw-mode ctw-tab-shape',
      framePressed: 'tabShapeFrameActive',
      earPressed: 'tabShapeEarActive',
      classicEarPressed: 'tabShapeClassicEarActive',
    })}
    <div class="ctw-controls" ref="controls" itemize="controlsList">
      <template>
        <div class="ctw-control">
          <div class="ctw-control-head">
            <span class="ctw-control-icon material-symbols-outlined" aria-hidden="true">{{icon}}</span>
            <label ${{ '@for': 'inputId', '@title': 'label', textContent: 'label' }}></label>
          </div>
          <input
            type="range"
            step="1"
            ${{
              '@id': 'inputId',
              '@min': 'min',
              '@max': 'max',
              '@data-theme-control': 'name',
              value: 'value',
              oninput: '^onControlInput',
            }}
          >
          <output ${{ '@data-theme-output': 'name' }}>{{value}}</output>
        </div>
      </template>
    </div>
  </section>
`;
