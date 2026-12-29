// The leaderboard REST routes (a copy of META_Sudoku_Server/src/server.js, as a handler instead of its own server).
// Routes: GET /health, GET /api/v1/leaderboard/sudoku/{board}, POST and DELETE /api/v1/scores. Spec: the game repo's docs/online-protocol.md.
import { boards, parseScore, isDeviceId } from './validate.js';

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

// Writes (POST, DELETE) per client address: at most writeLimit in writeWindowMs. shortcut: per process and kept in memory, fine for one instance.
const writeLimit = 30;
const writeWindowMs = 60000;
const writers = new Map(); // address -> { count, resetAt }
const tooMany = request => {
  const address = String(request.headers['x-forwarded-for'] || request.socket.remoteAddress || '').split(',')[0].trim();
  const now = Date.now();
  if (writers.size > 10000) for (const [key, slot] of writers) if (slot.resetAt <= now) writers.delete(key);
  const slot = writers.get(address);
  if (!slot || slot.resetAt <= now) { writers.set(address, { count: 1, resetAt: now + writeWindowMs }); return false; }
  return ++slot.count > writeLimit;
};

export const createHandler = ({ store, allowedOrigin = '*', maxBody = 2048 }) => async (request, response) => {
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
    console.error(error);
    if (!response.headersSent) send(500, { error: 'server' });
  }
};
