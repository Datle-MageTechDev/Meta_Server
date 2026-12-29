// WebSocket side of matchmaking: who may connect, how fast, idle timeout. The rules are in matchmaker.js.
import { WebSocket, WebSocketServer } from 'ws';
import { createMatchmaker } from './matchmaker.js';
import { clientAddress } from '../clientAddress.js';
import { GAME, PROTOCOL_VERSION } from '../protocol.js';
import { log } from '../log.js';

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
    maxPerAddress = maxConnections, // off unless set: needs the right proxyHops
    messagesPerSecond = 30,
    burst = 600, // what a link stalled for the whole idle timeout delivers at once
    idleTimeoutMs = 45000,
    pingMs = 15000,
  } = {},
) => {
  const matchmaker = createMatchmaker({ send, log });
  const perAddress = new Map(); // address -> open connections

  // Browsers always send Origin. A client without one is not a browser and could forge it anyway, so it is let in.
  const refusal = (req) => {
    if (allowedOrigin !== '*' && req.headers.origin && req.headers.origin !== allowedOrigin) return [403, 'origin'];
    if (wss.clients.size >= maxConnections) return [503, 'server full'];
    if ((perAddress.get(clientAddress(req, proxyHops)) || 0) >= maxPerAddress) return [429, 'too many per address'];
  };
  const verifyClient = ({ req }, done) => {
    const refused = refusal(req);
    if (!refused) return done(true);
    log.warn('connection refused', { reason: refused[1] });
    done(false, refused[0]);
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
      if (!allow()) {
        log.warn('connection closed', { reason: 'too many messages' });
        return socket.close(1008, 'too many messages');
      }
      idle.refresh();
      if (isBinary) return;
      try {
        matchmaker.message(socket, JSON.parse(data));
      } catch {
        log.warn('bad message'); // the parse error would quote the message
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
    socket.on('error', (error) => log.warn('socket error', { error: error.message })); // ws closes it; without a listener the process dies
  });
  wss.stats = matchmaker.stats;
  return wss;
};
