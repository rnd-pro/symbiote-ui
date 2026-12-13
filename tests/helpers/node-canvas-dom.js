/** Linkedom document for node-canvas tests, installed once per test process. */
import { parseHTML } from 'linkedom';

class TestCSSStyleSheet {
  replaceSync(text) {
    this.cssText = text;
  }
}

let originalSetTimeout = globalThis.setTimeout;
let timers = new Set();
let installed = false;

export function installDom() {
  if (installed) return;
  installed = true;
  let { window } = parseHTML('<!doctype html><html><body></body></html>');
  globalThis.requestAnimationFrame = (callback) => {
    let handle = originalSetTimeout(() => {
      timers.delete(handle);
      callback(Date.now());
    }, 0);
    timers.add(handle);
    return handle;
  };
  globalThis.cancelAnimationFrame = (handle) => {
    timers.delete(handle);
    clearTimeout(handle);
  };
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
    localStorage: {
      getItem: () => null,
      setItem: () => {},
    },
    getComputedStyle: () => ({
      transitionDuration: '0s',
      animationDuration: '0s',
      getPropertyValue: () => '',
    }),
  });
  window.document.adoptedStyleSheets = [];
}

export function teardownDom() {
  document.body.innerHTML = '';
  for (let handle of timers) clearTimeout(handle);
  timers.clear();
}

export async function settle() {
  await Promise.resolve();
  await new Promise((resolve) => originalSetTimeout(resolve, 0));
}

export async function createGraph() {
  let [{ NodeEditor, Node, Connection, Input, Output, Socket }] = await Promise.all([
    import('../../core/index.js'),
    import('../../canvas/NodeCanvas/NodeCanvas.js'),
  ]);
  let editor = new NodeEditor();
  let socket = new Socket('any');
  let nodes = ['a', 'b', 'c'].map((id) => {
    let node = new Node(id, { id });
    node.addOutput('out', new Output(socket, ''));
    node.addInput('in', new Input(socket, ''));
    editor.addNode(node);
    return node;
  });
  editor.addConnection(new Connection(nodes[0], 'out', nodes[1], 'in'));
  editor.addConnection(new Connection(nodes[1], 'out', nodes[2], 'in'));
  return editor;
}

export function renderedNodeIds(canvas) {
  return [...canvas.querySelectorAll('graph-node')].map((el) => el.getAttribute('node-id')).sort();
}
