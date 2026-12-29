// The REST routes. Spec: the game repo's docs/online-protocol.md.
import { boards, parseScore, isDeviceId } from './validate.js';
import { createRateLimiter } from './rateLimit.js';
import { StoreUnavailable } from './connect.js';
import { log } from '../log.js';

const defaultLimit = 10;
const maxLimit = 50;

class BodyTooLarge extends Error {}

const readBody = (request, maxBody) =>
  new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    request.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBody) {
        reject(new BodyTooLarge());
        request.resume();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    request.on('error', reject);
  });

/** Whether a request is one of the leaderboard's (the rest of the server answers the others). Takes the raw request line's URL: no parsing, so nothing can throw. */
export const isLeaderboardPath = (rawUrl) => {
  const path = String(rawUrl).split('?')[0];
  return path === '/health' || path.startsWith('/api/v1/');
};

const boardPath = /^\/api\/v1\/leaderboard\/sudoku\/([^/]+)$/;
const scoresPath = '/api/v1/scores';
const preflight = {
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

// Each route returns [status, body].
export const createHandler = ({
  store,
  allowedOrigin = '*',
  maxBody = 2048,
  tooMany = createRateLimiter(),
  stats = () => ({}),
}) => {
  // Always 200 while the process is up: a failing health check makes the host restart it and kill live matches.
  const health = async () => [
    200,
    { ok: true, database: await store.status(), ...stats(), uptimeSeconds: Math.round(process.uptime()) },
  ];

  const readBoard = async (board, searchParams) => {
    if (!boards.includes(board)) return [404, { error: 'unknown board' }];
    const asked = Number.parseInt(searchParams.get('limit'), 10);
    const limit = Number.isNaN(asked) ? defaultLimit : Math.min(maxLimit, Math.max(1, asked));
    const deviceId = searchParams.get('deviceId');
    return [200, await store.board(board, isDeviceId(deviceId) ? deviceId : null, limit)];
  };

  const postScore = async (request) => {
    let body;
    try {
      body = JSON.parse(await readBody(request, maxBody));
    } catch (error) {
      if (error instanceof BodyTooLarge) return [413, { error: 'body too large' }];
      return [400, { error: 'bad json' }];
    }
    const parsed = parseScore(body);
    if (!parsed.ok) return [400, { error: parsed.error }];
    await store.submit(parsed.value);
    return [201, { ok: true }];
  };

  const deleteScores = async (searchParams) => {
    const deviceId = searchParams.get('deviceId');
    if (!isDeviceId(deviceId)) return [400, { error: 'bad deviceId' }];
    return [200, { ok: true, removed: await store.remove(deviceId) }];
  };

  const route = async (request) => {
    const { pathname, searchParams } = new URL(request.url, 'http://localhost');
    const { method } = request;
    if (method === 'OPTIONS') return [204, undefined, preflight];
    if (method === 'GET' && pathname === '/health') return health();
    const board = pathname.match(boardPath)?.[1];
    if (method === 'GET' && board) return readBoard(board, searchParams);
    if (pathname === scoresPath && (method === 'POST' || method === 'DELETE')) {
      if (tooMany(request)) return [429, { error: 'slow down' }];
      return method === 'POST' ? postScore(request) : deleteScores(searchParams);
    }
    return [404, { error: 'not found' }];
  };

  const failure = (error) => {
    const lost = ['MongoNetworkError', 'MongoServerSelectionError'].includes(error.name);
    if (error instanceof StoreUnavailable || lost) return [503, { error: 'unavailable' }];
    log.error('request failed', { error });
    return [500, { error: 'server' }];
  };

  return async (request, response) => {
    const [status, body, headers] = await route(request).catch(failure);
    response.writeHead(status, {
      'Access-Control-Allow-Origin': allowedOrigin,
      'Content-Type': 'application/json',
      ...headers,
    });
    response.end(body === undefined ? undefined : JSON.stringify(body));
  };
};
