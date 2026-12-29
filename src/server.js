import http from 'node:http';
import { createHandler, isLeaderboardPath } from './leaderboard/handler.js';
import { createRateLimiter } from './leaderboard/rateLimit.js';
import { attachSockets } from './match/socket.js';

/** HTTP routes and the WebSocket on one server. Not listening yet. */
export const createServer = ({ store, allowedOrigin = '*', proxyHops = 1, ...socketOptions } = {}) => {
  const origin = allowedOrigin.replace(/\/$/, '');
  const leaderboard = createHandler({
    store,
    allowedOrigin: origin,
    tooMany: createRateLimiter({ proxyHops }),
    stats: () => server.sockets.stats(),
  });
  const server = http.createServer((req, res) => {
    if (isLeaderboardPath(req.url)) return leaderboard(req, res);
    res.writeHead(req.url === '/' ? 200 : 404);
    res.end(req.url === '/' ? 'ok' : '');
  });
  server.sockets = attachSockets(server, { allowedOrigin: origin, proxyHops, ...socketOptions });
  return server;
};
