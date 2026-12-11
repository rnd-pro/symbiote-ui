// The page's end of the relay (`webmcp/relay-server.js`): runs the tools an agent outside the page calls, usually
// through `executeWebMCPTool` so they are the same registrations the page offers in the browser, and hears the
// service's own events.

/**
 * @param {Object} options
 * @param {(name: string, input: Record<string, unknown>) => Promise<unknown>} options.run runs a tool; a rejection is
 *   returned to the caller as the call's error
 * @param {Record<string, (data: any) => void>} [options.on] handlers of the service's events by name
 * @param {string} [options.base] the routes' path prefix
 * @returns {{ close: () => void }}
 */
export function connectRelay({ run, on = {}, base = '/relay' }) {
  let events = new EventSource(`${base}/events`);

  /**
   * @param {Record<string, unknown>} answer
   */
  let reply = (answer) => fetch(`${base}/result`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
    },
    body: JSON.stringify(answer),
  });

  events.addEventListener('call', async (event) => {
    let { id, name, input } = JSON.parse(event.data);
    try {
      await reply({
        id,
        result: await run(name, input),
      });
    } catch (error) {
      await reply({
        id,
        error: error.message,
      });
    }
  });
  for (let [name, handler] of Object.entries(on)) events.addEventListener(name, (event) => handler(JSON.parse(event.data)));
  return {
    close: () => events.close(),
  };
}
