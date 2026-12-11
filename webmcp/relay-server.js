// A local service's open page as a tool host for agents outside it. The tools that act on the interface live in the
// page (its WebMCP registrations); the service forwards an agent's call to the open page and returns its answer. The
// page listens on one event stream (`webmcp/relay-client.js`), which also carries the service's own events.

const CALL_TIMEOUT_MS = 20000;

/**
 * @param {import('node:http').ServerResponse} response
 * @param {number} status
 * @param {unknown} body
 */
function sendJson(response, status, body) {
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  response.end(JSON.stringify(body));
}

/**
 * @param {import('node:http').IncomingMessage} request
 */
async function readJson(request) {
  let body = '';
  for await (let chunk of request) body += chunk;
  return body ? JSON.parse(body) : {};
}

/**
 * @param {Object} [options]
 * @param {string} [options.base] the routes' path prefix
 * @param {number} [options.timeoutMs] how long a call waits for the page
 * @param {string} [options.noPage] the error of a call while no page is open
 */
export function createPageRelay({
  base = '/relay',
  timeoutMs = CALL_TIMEOUT_MS,
  noPage = 'no page is open to run the interface tools',
} = {}) {
  /** @type {Set<import('node:http').ServerResponse>} */
  let pages = new Set();
  /** @type {Map<string, { resolve: (value: unknown) => void, reject: (error: Error) => void, timer: NodeJS.Timeout }>} */
  let pending = new Map();
  let nextId = 1;

  /**
   * @param {string} event
   * @param {unknown} data
   * @param {Iterable<import('node:http').ServerResponse>} [to]
   */
  let emit = (event, data, to = pages) => {
    for (let page of to) page.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  return {
    /** The routes' path prefix. */
    base,

    /** Whether a page is open to run tools. */
    get attached() {
      return pages.size > 0;
    },

    /**
     * Sends an event to every open page (the page's `on[event]` handler receives `data`).
     *
     * @param {string} event any name but `call`
     * @param {unknown} data
     */
    emit(event, data) {
      if (event === 'call') throw new Error('the call event belongs to the relay');
      emit(event, data);
    },

    /**
     * Runs a tool in the most recently opened page.
     *
     * @param {string} name
     * @param {Record<string, unknown>} input
     */
    call(name, input) {
      let page = [...pages].at(-1);
      if (!page) return Promise.reject(new Error(noPage));
      let id = String(nextId++);
      return new Promise((resolve, reject) => {
        let timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`${name}: the page did not answer in ${timeoutMs / 1000} s`));
        }, timeoutMs);
        pending.set(id, {
          resolve,
          reject,
          timer,
        });
        emit('call', {
          id,
          name,
          input,
        }, [
          page,
        ]);
      });
    },

    /**
     * The page's routes: `GET <base>/events` (its event stream) and `POST <base>/result` (a tool's answer).
     *
     * @param {string} path
     * @param {import('node:http').IncomingMessage} request
     * @param {import('node:http').ServerResponse} response
     */
    async handle(path, request, response) {
      if (path === `${base}/events` && request.method === 'GET') {
        response.writeHead(200, {
          'content-type': 'text/event-stream',
          'cache-control': 'no-store',
          connection: 'keep-alive',
        });
        response.write(': relay\n\n');
        pages.add(response);
        request.on('close', () => pages.delete(response));
        return;
      }
      if (path === `${base}/result` && request.method === 'POST') {
        let { id, result, error } = await readJson(request);
        let call = pending.get(String(id));
        if (call) {
          pending.delete(String(id));
          clearTimeout(call.timer);
          if (error) call.reject(new Error(error));
          else call.resolve(result);
        }
        sendJson(response, call ? 200 : 404, {});
        return;
      }
      sendJson(response, 404, {
        error: 'not found',
      });
    },

    close() {
      for (let page of pages) page.end();
      pages.clear();
      for (let call of pending.values()) {
        clearTimeout(call.timer);
        call.reject(new Error('the service stopped'));
      }
      pending.clear();
    },
  };
}
