import {
  normalizeCascadeGeometryRegister,
  normalizeCascadeThemeOptions,
} from './cascade-theme.js';

/**
 * @param {HTMLElement & { storageKey: string, targetSelector: string }} control
 * @param {(change: { state?: object, register?: string }) => void} update
 * @returns {() => void}
 */
export function observeCascadeThemeControl(control, update) {
  let doc = control.ownerDocument;
  let onChange = (event) => {
    if (event.target === control || !control.isConnected) return;
    let detail = event.detail;
    if (!detail) return;
    let storageKey = detail.storageKey || event.target?.storageKey;
    if (storageKey && storageKey !== control.storageKey) return;
    let target = control.targetSelector ? doc.querySelector(control.targetSelector) : doc.documentElement;
    let changedTarget = detail.targetSelector ? doc.querySelector(detail.targetSelector)
      : storageKey ? doc.documentElement : event.target;
    if (!target || target !== changedTarget) return;
    let change = {};
    if (detail.state) change.state = normalizeCascadeThemeOptions(detail.state);
    if (Object.hasOwn(detail, 'register')) {
      change.register = normalizeCascadeGeometryRegister(detail.register);
    }
    if (change.state || Object.hasOwn(change, 'register')) update(change);
  };
  let events = ['cascade-theme-change', 'cascade-geometry-register-change'];
  for (let name of events) doc.addEventListener(name, onChange);
  return () => {
    for (let name of events) doc.removeEventListener(name, onChange);
  };
}
