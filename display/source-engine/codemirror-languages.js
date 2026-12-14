// Language support loads on first use, so a bundler keeps each grammar in its own chunk.
let loadJavaScript = (config) => import('@codemirror/lang-javascript').then((module) => module.javascript(config));
let loadHtml = () => import('@codemirror/lang-html').then((module) => module.html());

const LANGUAGE_LOADERS = Object.freeze({
  js: () => loadJavaScript({
    jsx: true,
  }),
  mjs: () => loadJavaScript({}),
  cjs: () => loadJavaScript({}),
  jsx: () => loadJavaScript({
    jsx: true,
  }),
  typescript: () => loadJavaScript({
    typescript: true,
    jsx: true,
  }),
  ts: () => loadJavaScript({
    typescript: true,
  }),
  tsx: () => loadJavaScript({
    typescript: true,
    jsx: true,
  }),
  json: () => import('@codemirror/lang-json').then((module) => module.json()),
  css: () => import('@codemirror/lang-css').then((module) => module.css()),
  html: loadHtml,
  htm: loadHtml,
  md: () => import('@codemirror/lang-markdown').then((module) => module.markdown()),
  markdown: () => import('@codemirror/lang-markdown').then((module) => module.markdown()),
});

let cache = new Map();

/**
 * @param {string} language a source-viewer language id
 * @returns {Promise<any>} the language extension, or an empty one for plain text and unknown languages
 */
export function loadLanguageSupport(language) {
  let load = LANGUAGE_LOADERS[String(language || '').toLowerCase()];
  if (!load) return Promise.resolve([]);
  if (!cache.has(load)) {
    cache.set(load, load().catch(() => {
      cache.delete(load);
      return [];
    }));
  }
  return cache.get(load);
}
