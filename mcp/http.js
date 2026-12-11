// A Model Context Protocol endpoint over Streamable HTTP with JSON responses, for a local service that agents on the
// same machine (Claude Code, Codex, OpenCode or any MCP client) connect to. The service supplies its methods (tools,
// resources, prompts) and its guard; this module keeps the JSON-RPC framing, sessions and protocol negotiation.

import { randomUUID } from 'node:crypto';

export const MCP_PROTOCOL_VERSIONS = [
  '2025-06-18',
  '2025-03-26',
  '2024-11-05',
];

export const MCP_SESSION_HEADER = 'mcp-session-id';

export const RPC_ERRORS = {
  parse: -32700,
  invalidRequest: -32600,
  methodNotFound: -32601,
  invalidParams: -32602,
};

const SESSION_IDLE_MS = 6 * 60 * 60 * 1000;

/**
 * An error a method throws to answer with a JSON-RPC error of this code.
 *
 * @param {number} code
 * @param {string} message
 */
export function rpcFailure(code, message) {
  return Object.assign(new Error(message), {
    code,
  });
}

/**
 * Refuses a request that is not addressed to a loopback host, comes from another origin's page, or lacks the bearer
 * token: other users of the machine can reach loopback too, and a browser page must not reach the service.
 *
 * @param {import('node:http').IncomingMessage} request
 * @param {Object} options
 * @param {string} options.token
 * @param {string} [options.tokenHint] how a client gets the token
 * @returns {[number, string] | null} status and reason, or null to accept
 */
export function loopbackRefusal(request, { token, tokenHint = 'a bearer token is required' }) {
  let host = request.headers.host ?? '';
  if (!/^(127\.0\.0\.1|localhost):\d+$/.test(host)) return [403, 'the service answers on its loopback address only'];
  let origin = request.headers.origin;
  if (origin && origin !== `http://${host}`) return [403, 'MCP requests from another origin are refused'];
  if (request.headers.authorization !== `Bearer ${token}`) return [401, tokenHint];
  return null;
}

/**
 * @param {import('node:http').ServerResponse} response
 * @param {number} status
 * @param {unknown} [body]
 * @param {Record<string, string>} [headers]
 */
function send(response, status, body, headers = {}) {
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    ...headers,
  });
  response.end(body === undefined ? '' : JSON.stringify(body));
}

/**
 * @param {unknown} id
 * @param {number} code
 * @param {string} message
 */
function rpcError(id, code, message) {
  return {
    jsonrpc: '2.0',
    id: id ?? null,
    error: {
      code,
      message,
    },
  };
}

/**
 * @template {Record<string, unknown>} Session
 * @param {Object} options
 * @param {{ name: string, title?: string, version: string }} options.serverInfo
 * @param {Record<string, (params: any, session: Session & { id: string }) => unknown>} options.methods by JSON-RPC
 *   method (`tools/list`, `tools/call`, ...); a thrown error with a `code` (see `rpcFailure`) becomes that error
 * @param {(request: import('node:http').IncomingMessage) => [number, string] | null} options.authorize
 * @param {string | (() => string)} [options.instructions]
 * @param {Record<string, unknown>} [options.capabilities] default: one entry per method family offered
 * @param {() => Session} [options.createSession] the state a session keeps (default: none)
 * @param {number} [options.sessionIdleMs]
 * @returns {(request: import('node:http').IncomingMessage, response: import('node:http').ServerResponse) => Promise<void>}
 */
export function createMcpHttpHandler({
  serverInfo,
  methods,
  authorize,
  instructions,
  capabilities,
  createSession = () => /** @type {Session} */ ({}),
  sessionIdleMs = SESSION_IDLE_MS,
}) {
  /** @type {Map<string, { session: Session & { id: string }, seen: number }>} */
  let sessions = new Map();
  /** @type {Record<string, (params: any, session: any) => unknown>} */
  let handlers = {
    ping: () => ({}),
    ...methods,
  };
  let offered = capabilities ?? Object.fromEntries(['tools', 'resources', 'prompts']
    .filter((family) => Object.keys(handlers).some((method) => method.startsWith(`${family}/`)))
    .map((family) => [
      family,
      {},
    ]));

  let prune = () => {
    let now = Date.now();
    for (let [id, entry] of sessions) if (now - entry.seen > sessionIdleMs) sessions.delete(id);
  };

  /**
   * @param {any} message
   * @param {any} session
   */
  let answer = async (message, session) => {
    if (message?.jsonrpc !== '2.0' || typeof message.method !== 'string') return rpcError(message?.id, RPC_ERRORS.invalidRequest, 'not a JSON-RPC 2.0 request');
    if (message.id === undefined) return null;
    let handler = handlers[message.method];
    if (!handler) return rpcError(message.id, RPC_ERRORS.methodNotFound, `${message.method} is not supported`);
    try {
      return {
        jsonrpc: '2.0',
        id: message.id,
        result: await handler(message.params, session),
      };
    } catch (error) {
      return rpcError(message.id, error.code ?? RPC_ERRORS.invalidParams, error.message);
    }
  };

  /**
   * @param {any} message
   */
  let initialize = (message) => {
    prune();
    let id = randomUUID();
    sessions.set(id, {
      session: {
        ...createSession(),
        id,
      },
      seen: Date.now(),
    });
    let asked = message.params?.protocolVersion;
    let text = typeof instructions === 'function' ? instructions() : instructions;
    return {
      id,
      body: {
        jsonrpc: '2.0',
        id: message.id,
        result: {
          protocolVersion: MCP_PROTOCOL_VERSIONS.includes(asked) ? asked : MCP_PROTOCOL_VERSIONS[0],
          capabilities: offered,
          serverInfo,
          ...(text ? {
            instructions: text,
          } : {}),
        },
      },
    };
  };

  return async function handleMcp(request, response) {
    let refused = authorize(request);
    if (refused) {
      send(response, refused[0], {
        error: refused[1],
      });
      return;
    }
    let sessionId = String(request.headers[MCP_SESSION_HEADER] ?? '');
    if (request.method === 'DELETE') {
      send(response, sessions.delete(sessionId) ? 200 : 404);
      return;
    }
    if (request.method !== 'POST') {
      send(response, 405, undefined, {
        allow: 'POST, DELETE',
      });
      return;
    }
    let body = '';
    for await (let chunk of request) body += chunk;
    let message;
    try {
      message = JSON.parse(body);
    } catch (error) {
      send(response, 400, rpcError(null, RPC_ERRORS.parse, error.message));
      return;
    }
    if (message?.method === 'initialize') {
      let { id, body: result } = initialize(message);
      send(response, 200, result, {
        [MCP_SESSION_HEADER]: id,
      });
      return;
    }
    let entry = sessions.get(sessionId);
    if (!entry) {
      send(response, sessionId ? 404 : 400, rpcError(null, RPC_ERRORS.invalidRequest, sessionId ? 'unknown MCP session: initialize again' : `the ${MCP_SESSION_HEADER} header is required`));
      return;
    }
    entry.seen = Date.now();
    let batch = Array.isArray(message);
    let answers = (await Promise.all((batch ? message : [message]).map((item) => answer(item, entry.session)))).filter(Boolean);
    if (!answers.length) {
      send(response, 202);
      return;
    }
    send(response, 200, batch ? answers : answers[0]);
  };
}
