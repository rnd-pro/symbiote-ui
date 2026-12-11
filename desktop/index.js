// The page's side of the optional desktop shell (the `symbiote-desktop` Tauri plugin in crates/symbiote-desktop).
// In a plain browser, or in a desktop window that does not allow these commands, every call returns null, so a page
// works the same with and without the shell.

const PLUGIN = 'symbiote-desktop';

/**
 * @typedef {Object} WebviewSnapshot
 * @property {string} mimeType
 * @property {number} width
 * @property {number} height
 * @property {string} dataUrl
 */

/**
 * @typedef {Object} ServiceStatus
 * @property {number} protocol
 * @property {string} id
 * @property {string} state starting, running, attached, restarting, failed or stopped
 * @property {string | null} url
 * @property {number} restarts
 * @property {string | null} lastError
 */

/** The protocol of the plugin's commands this module speaks. */
export const DESKTOP_PROTOCOL = 1;

/**
 * @returns {((command: string, args?: Record<string, unknown>) => Promise<any>) | null}
 */
function tauriInvoke() {
  return /** @type {any} */ (globalThis).__TAURI__?.core?.invoke ?? null;
}

/** Whether the page runs in a desktop window that offers the plugin's commands. */
export function isDesktop() {
  return Boolean(tauriInvoke());
}

/**
 * @param {string} command
 * @param {Record<string, unknown>} [args]
 */
async function invoke(command, args) {
  let call = tauriInvoke();
  if (!call) return null;
  return call(`plugin:${PLUGIN}|${command}`, args);
}

/**
 * A PNG of this page as the window draws it, or of a region of it in CSS pixels, without a capture prompt.
 *
 * @param {{ x: number, y: number, width: number, height: number }} [rect]
 * @returns {Promise<WebviewSnapshot | null>}
 */
export function captureWebview(rect) {
  return invoke('capture_webview', {
    rect: rect ?? null,
  });
}

/**
 * The state of a service the shell supervises (the first one when `id` is left out).
 *
 * @param {string} [id]
 * @returns {Promise<ServiceStatus | null>}
 */
export async function getServiceStatus(id) {
  let status = await invoke('service_status', {
    id: id ?? null,
  });
  if (status && status.protocol !== DESKTOP_PROTOCOL) throw new Error(`symbiote-desktop protocol ${status.protocol} is not ${DESKTOP_PROTOCOL}`);
  return status;
}

/**
 * Restart a supervised service.
 *
 * @param {string} [id]
 * @returns {Promise<ServiceStatus | null>}
 */
export function restartService(id) {
  return invoke('service_restart', {
    id: id ?? null,
  });
}
