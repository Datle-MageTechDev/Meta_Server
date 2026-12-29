// The leaderboard REST routes (a copy of META_Sudoku_Server/src/server.js, as a handler instead of its own server).
// Routes: GET /health, GET /api/v1/leaderboard/sudoku/{board}, POST and DELETE /api/v1/scores. Spec: the game repo's docs/online-protocol.md.
import { boards, parseScore, isDeviceId } from './validate.js';
import { createRateLimiter } from './rateLimit.js';
import { StoreUnavailable } from './connect.js';

const defaultLimit = 10;
const maxLimit = 50;

class BodyTooLarge extends Error {}

const readBody = (request, maxBody) => new Promise((resolve, reject) => {
  const chunks = [];
  let size = 0;
  request.on('data', chunk => {
    size += chunk.length;
    if (size > maxBody) { reject(new BodyTooLarge()); request.resume(); return; }
    chunks.push(chunk);
  });
  request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
  request.on('error', reject);
});

/** Whether a request is one of the leaderboard's (the rest of the server answers the others). Takes the raw request line's URL: no parsing, so nothing can throw. */
export const isLeaderboardPath = rawUrl => {
  const path = String(rawUrl).split('?')[0];
  return path === '/health' || path.startsWith('/api/v1/');
};

export const createHandler = ({ store, allowedOrigin = '*', maxBody = 2048, tooMany = createRateLimiter() }) => async (request, response) => {
  const send = (status, body, headers = {}) => {
    response.writeHead(status, { 'Access-Control-Allow-Origin': allowedOrigin, 'Content-Type': 'application/json', ...headers });
    response.end(body === undefined ? undefined : JSON.stringify(body));
  };
  try {
    const url = new URL(request.url, 'http://localhost');
    const { pathname, searchParams } = url;
    if (request.method === 'OPTIONS') {
      return send(204, undefined, { 'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' });
    }
    if (request.method === 'GET' && pathname === '/health') return send(200, { ok: true });

    const boardMatch = pathname.match(/^\/api\/v1\/leaderboard\/sudoku\/([^/]+)$/);
    if (request.method === 'GET' && boardMatch) {
      if (!boards.includes(boardMatch[1])) return send(404, { error: 'unknown board' });
      const asked = Number.parseInt(searchParams.get('limit'), 10);
      const limit = Number.isNaN(asked) ? defaultLimit : Math.min(maxLimit, Math.max(1, asked));
      const deviceId = searchParams.get('deviceId');
      return send(200, await store.board(boardMatch[1], isDeviceId(deviceId) ? deviceId : null, limit));
    }

    if (pathname === '/api/v1/scores' && (request.method === 'POST' || request.method === 'DELETE') && tooMany(request)) return send(429, { error: 'slow down' });

    if (pathname === '/api/v1/scores' && request.method === 'POST') {
      let body;
      try { body = JSON.parse(await readBody(request, maxBody)); } catch (error) {
        if (error instanceof BodyTooLarge) return send(413, { error: 'body too large' });
        return send(400, { error: 'bad json' });
      }
      const parsed = parseScore(body);
      if (!parsed.ok) return send(400, { error: parsed.error });
      await store.submit(parsed.value);
      return send(201, { ok: true });
    }

    if (pathname === '/api/v1/scores' && request.method === 'DELETE') {
      const deviceId = searchParams.get('deviceId');
      if (!isDeviceId(deviceId)) return send(400, { error: 'bad deviceId' });
      return send(200, { ok: true, removed: await store.remove(deviceId) });
    }

    return send(404, { error: 'not found' });
  } catch (error) {
    if (error instanceof StoreUnavailable) return send(503, { error: 'unavailable' });
    console.error(error);
    if (!response.headersSent) send(500, { error: 'server' });
  }
};
