import { html } from '@symbiotejs/symbiote';

// Text comes from the host label attributes listed in cascade-theme-labels.js; `label` names one of them.
export function cascadeThemeActionButton({ action, className = '', icon, label, onClick }) {
  return html`
    <button type="button" class="${className}" data-action="${action}" ${{ onclick: onClick, title: `@${label}`, '@aria-label': `@${label}` }}>
      <span class="material-symbols-outlined" aria-hidden="true">${icon}</span>
    </button>
  `;
}

export function cascadeThemeModeControls({ className, darkPressed, lightPressed }) {
  return html`
    <div class="${className}" role="group" ${{ '@aria-label': '@mode-label' }}>
      <button type="button" data-theme-mode="dark" ${{ onclick: 'onModePick', '@aria-pressed': darkPressed, textContent: '@dark-label' }}></button>
      <button type="button" data-theme-mode="light" ${{ onclick: 'onModePick', '@aria-pressed': lightPressed, textContent: '@light-label' }}></button>
    </div>
  `;
}

export function cascadeThemeVariantControls({ className, modernPressed, classicPressed, defaultPressed }) {
  return html`
    <div class="${className}" role="group" ${{ '@aria-label': '@variant-label' }}>
      <button type="button" data-theme-variant="default" ${{ onclick: 'onVariantPick', '@aria-pressed': defaultPressed, '@hidden': '!hasDefaultVariant', textContent: '@default-label' }}></button>
      <button type="button" data-theme-variant="modern" ${{ onclick: 'onVariantPick', '@aria-pressed': modernPressed, textContent: '@modern-label' }}></button>
      <button type="button" data-theme-variant="classic" ${{ onclick: 'onVariantPick', '@aria-pressed': classicPressed, textContent: '@classic-label' }}></button>
    </div>
  `;
}

export function cascadeThemeTabShapeControls({ className, framePressed, earPressed, classicEarPressed }) {
  return html`
    <div class="${className}" role="group" ${{ '@aria-label': '@tab-shape-label' }}>
      <button type="button" data-tab-shape="frame" ${{ onclick: 'onTabShapePick', '@aria-pressed': framePressed, textContent: '@frame-label' }}></button>
      <button type="button" data-tab-shape="ear" ${{ onclick: 'onTabShapePick', '@aria-pressed': earPressed, textContent: '@ear-label' }}></button>
      <button type="button" data-tab-shape="classic-ear" ${{ onclick: 'onTabShapePick', '@aria-pressed': classicEarPressed, textContent: '@classic-ear-label' }}></button>
    </div>
  `;
}

export function cascadeThemeLocaleControls({
  className,
  hidden = '!hasLocale',
  enPressed,
  ruPressed,
  esPressed,
}) {
  return html`
    <div class="${className}" role="group" ${{ '@aria-label': '@language-label', '@hidden': hidden }}>
      <button type="button" data-locale="en" ${{ onclick: 'onLocalePick', '@aria-pressed': enPressed }}>EN</button>
      <button type="button" data-locale="ru" ${{ onclick: 'onLocalePick', '@aria-pressed': ruPressed }}>RU</button>
      <button type="button" data-locale="es" ${{ onclick: 'onLocalePick', '@aria-pressed': esPressed }}>ES</button>
    </div>
  `;
}

export function cascadeThemeRegisterControls({
  className,
  defaultPressed,
  productPressed,
  toolPressed,
  spaciousPressed,
}) {
  return html`
    <div class="${className}" role="group" ${{ '@aria-label': '@register-label' }}>
      <button type="button" data-geometry-register="" ${{ onclick: 'onRegisterPick', '@aria-pressed': defaultPressed, textContent: '@default-label' }}></button>
      <button type="button" data-geometry-register="product" ${{ onclick: 'onRegisterPick', '@aria-pressed': productPressed, textContent: '@product-label' }}></button>
      <button type="button" data-geometry-register="tool" ${{ onclick: 'onRegisterPick', '@aria-pressed': toolPressed, textContent: '@tool-label' }}></button>
      <button type="button" data-geometry-register="spacious" ${{ onclick: 'onRegisterPick', '@aria-pressed': spaciousPressed, textContent: '@spacious-label' }}></button>
    </div>
  `;
}

export function cascadeThemeTargetControls({
  className,
  listClassName,
  targetClassName,
  labelClassName,
  targetItemClassName = '',
  hidden = '!hasTargets',
  onTargetPick = '^onTargetPick',
  includeRemove = false,
  removeClassName = '',
  removeHidden = 'removeHidden',
  onTargetRemove = '^onTargetRemove',
  includePick = false,
  pickClassName = '',
  pickHidden = '!pickable',
  pickPressed = 'picking',
  onPickStart = 'onPickStart',
  includeApplyAll = false,
  applyAllClassName = '',
  applyAllHidden = '!hasTargets',
  onApplyAll = 'onApplyAll',
}) {
  return html`
    <div class="${className}" role="group" ${{ '@aria-label': '@target-label', '@hidden': hidden }}>
      <div class="${listClassName}" itemize="targets">
        <template>
          ${includeRemove ? html`
            <div class="${targetItemClassName}">
              <button type="button" class="${targetClassName}" ${{ onclick: onTargetPick, '@data-target-id': 'id', '@aria-pressed': 'active', title: 'hint' }}>
                <span class="material-symbols-outlined" aria-hidden="true">{{icon}}</span>
                <span class="${labelClassName}">{{label}}</span>
              </button>
              <button type="button" class="${removeClassName}" ${{ onclick: onTargetRemove, '@data-target-id': 'id', '@hidden': removeHidden, title: 'removeLabel', '@aria-label': 'removeLabel' }}>
                <span class="material-symbols-outlined" aria-hidden="true">delete</span>
              </button>
            </div>
          ` : html`
            <button type="button" class="${targetClassName}" ${{ onclick: onTargetPick, '@data-target-id': 'id', '@aria-pressed': 'active', title: 'hint' }}>
              <span class="material-symbols-outlined" aria-hidden="true">{{icon}}</span>
              <span class="${labelClassName}">{{label}}</span>
            </button>
          `}
        </template>
      </div>
      ${includePick ? html`
        <button type="button" class="${pickClassName}" ${{ onclick: onPickStart, '@aria-pressed': pickPressed, '@hidden': pickHidden, title: '@pick-target-label', '@aria-label': '@pick-target-label' }}>
          <span class="material-symbols-outlined" aria-hidden="true">colorize</span>
        </button>
      ` : ''}
      ${includeApplyAll ? html`
        <button type="button" class="${applyAllClassName}" ${{ onclick: onApplyAll, '@hidden': applyAllHidden, title: '@apply-all-label', '@aria-label': '@apply-all-label' }}>
          <span class="material-symbols-outlined" aria-hidden="true">select_all</span>
        </button>
      ` : ''}
    </div>
  `;
}
