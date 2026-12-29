// WebSocket side of matchmaking: who may connect, how fast, idle timeout. The rules are in matchmaker.js.
import { WebSocket, WebSocketServer } from 'ws';
import { createMatchmaker } from './matchmaker.js';
import { clientAddress } from '../clientAddress.js';
import { GAME, PROTOCOL_VERSION } from '../protocol.js';

const send = (socket, type, payload, extra) => {
  if (socket.readyState === WebSocket.OPEN)
    socket.send(JSON.stringify({ v: PROTOCOL_VERSION, game: GAME, type, payload, ...extra }));
};

/** A token bucket: `burst` messages at once, refilled at `perSecond`. Returns () => false when it is empty. */
const createBucket = (perSecond, burst) => {
  let tokens = burst;
  let last = Date.now();
  return () => {
    const now = Date.now();
    tokens = Math.min(burst, tokens + ((now - last) / 1000) * perSecond);
    last = now;
    return --tokens >= 0;
  };
};

/**
 * A connection silent for idleTimeoutMs is dead (no close ever arrives) and is cut. The server pings too: a hidden page
 * stops the client's own ping (it runs on the game loop), but the browser still answers a protocol ping.
 */
export const attachSockets = (
  httpServer,
  {
    allowedOrigin = '*',
    proxyHops = 1,
    maxConnections = 500,
    maxPerAddress = 20,
    messagesPerSecond = 30,
    burst = 60,
    idleTimeoutMs = 45000,
    pingMs = 15000,
  } = {},
) => {
  const matchmaker = createMatchmaker({ send });
  const perAddress = new Map(); // address -> open connections
  const origin = allowedOrigin.replace(/\/$/, '');

  // Browsers always send Origin. A client without one is not a browser and could forge it anyway, so it is let in.
  const verifyClient = ({ req }, done) => {
    if (origin !== '*' && req.headers.origin && req.headers.origin !== origin) return done(false, 403);
    if (wss.clients.size >= maxConnections) return done(false, 503);
    if ((perAddress.get(clientAddress(req, proxyHops)) || 0) >= maxPerAddress) return done(false, 429);
    done(true);
  };
  const wss = new WebSocketServer({ server: httpServer, path: '/ws', maxPayload: 16384, verifyClient });

  wss.on('connection', (socket, request) => {
    const address = clientAddress(request, proxyHops);
    perAddress.set(address, (perAddress.get(address) || 0) + 1);
    matchmaker.connect(socket);
    const allow = createBucket(messagesPerSecond, burst);
    const idle = setTimeout(() => socket.terminate(), idleTimeoutMs);
    const beat = setInterval(() => socket.ping(), pingMs);
    socket.on('pong', () => idle.refresh());
    socket.on('message', (data, isBinary) => {
      if (socket.readyState !== WebSocket.OPEN) return;
      if (!allow()) return socket.close(1008, 'too many messages');
      idle.refresh();
      if (isBinary) return;
      try {
        matchmaker.message(socket, JSON.parse(data));
      } catch (error) {
        console.log('bad message', error.message);
      }
    });
    socket.on('close', () => {
      clearTimeout(idle);
      clearInterval(beat);
      const left = perAddress.get(address) - 1;
      if (left) perAddress.set(address, left);
      else perAddress.delete(address);
      matchmaker.disconnect(socket);
    });
    socket.on('error', (error) => console.log('socket error', error.message)); // ws closes it; without a listener the process dies
  });
  return wss;
};
