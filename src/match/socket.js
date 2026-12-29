// WebSocket side of matchmaking: frames in and out, idle timeout. The rules are in matchmaker.js.
import { WebSocket, WebSocketServer } from 'ws';
import { createMatchmaker } from './matchmaker.js';

const send = (socket, type, payload, extra) => {
  if (socket.readyState === WebSocket.OPEN)
    socket.send(JSON.stringify({ v: 1, game: 'sudoku', type, payload, ...extra }));
};

/**
 * A connection silent for idleTimeoutMs is dead (no close ever arrives) and is cut. The server pings too: a hidden page
 * stops the client's own ping (it runs on the game loop), but the browser still answers a protocol ping.
 */
export const attachSockets = (httpServer, { idleTimeoutMs = 45000, pingMs = 15000 } = {}) => {
  const matchmaker = createMatchmaker({ send });
  const wss = new WebSocketServer({ server: httpServer, path: '/ws', maxPayload: 16384 });
  wss.on('connection', (socket) => {
    matchmaker.connect(socket);
    const idle = setTimeout(() => socket.terminate(), idleTimeoutMs);
    const beat = setInterval(() => socket.ping(), pingMs);
    socket.on('pong', () => idle.refresh());
    socket.on('message', (data, isBinary) => {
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
      matchmaker.disconnect(socket);
    });
    socket.on('error', (error) => console.log('socket error', error.message)); // ws closes it; without a listener the process dies
  });
  return wss;
};
