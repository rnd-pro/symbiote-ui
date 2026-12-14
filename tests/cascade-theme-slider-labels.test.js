import { acquireCurrentTestFileLock } from './test-lock.js';
await acquireCurrentTestFileLock(import.meta.url);

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseHTML } from 'linkedom';
import { installLinkedomCSSStyleDeclaration } from './helpers/linkedom-css-style.js';

class TestCSSStyleSheet {
  replaceSync(text) {
    this.cssText = text;
  }
}

function installDom() {
  let { window } = parseHTML('<!doctype html><html><body></body></html>');
  installLinkedomCSSStyleDeclaration(window);
  let values = new Map();
  Object.defineProperty(window, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, String(value)),
      removeItem: (key) => values.delete(key),
    },
  });
  Object.assign(globalThis, {
    window,
    document: window.document,
    HTMLElement: window.HTMLElement,
    Element: window.Element,
    customElements: window.customElements,
    Node: window.Node,
    Event: window.Event,
    CustomEvent: window.CustomEvent,
    MutationObserver: window.MutationObserver,
    CSSStyleSheet: TestCSSStyleSheet,
    requestAnimationFrame: (callback) => setTimeout(callback, 0),
    cancelAnimationFrame: (id) => clearTimeout(id),
  });
  window.document.adoptedStyleSheets = [];
  Object.defineProperty(window.HTMLElement.prototype, 'adoptedStyleSheets', {
    configurable: true,
    get() {
      return this.__symbioteSsrSheets || [];
    },
    set(value) {
      this.__symbioteSsrSheets = value;
    },
  });
  globalThis.getComputedStyle = (element) => ({
    getPropertyValue(property) {
      return element.style?.getPropertyValue?.(property) || '';
    },
  });
  globalThis.matchMedia = () => ({
    matches: false,
  });
}

async function nextRenderTick() {
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

/** @param {Element} widget */
function sliderNames(widget) {
  return Object.fromEntries([...widget.querySelectorAll('.ctw-control')].map((row) => [
    row.querySelector('input').dataset.themeControl,
    row.querySelector('label').textContent,
  ]));
}

installDom();
await import('../themes/CascadeThemeWidget/CascadeThemeWidget.js');

test('cascade-theme-widget names its sliders from host attributes and falls back to the control name', async () => {
  let widget = document.createElement('cascade-theme-widget');
  widget.setAttribute('brightness-label', 'Яркость');
  document.body.append(widget);
  await nextRenderTick();

  let names = sliderNames(widget);
  assert.deepEqual(Object.keys(names), [
    'brightness',
    'contrast',
    'chroma',
    'hue',
    'pattern',
  ]);
  assert.equal(names.brightness, 'Яркость');
  assert.equal(names.contrast, 'contrast', 'a slider without a host label keeps its control name');

  widget.setAttribute('contrast-label', 'Contraste');
  await nextRenderTick();
  assert.equal(sliderNames(widget).contrast, 'Contraste', 'a later host label renames the slider');
  for (let row of widget.querySelectorAll('.ctw-control')) {
    assert.equal(row.querySelector('label').getAttribute('for'), row.querySelector('input').id);
    assert.equal(row.querySelector('label').title, row.querySelector('label').textContent, 'a cut label keeps its full name in the title');
  }
  widget.remove();
});
