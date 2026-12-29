// A stand-in for the real matchmaking service, for trying the client on one machine. Not production code.
// Run: npm run online:server   then open two tabs on http://localhost:5173/?online
// It relays: pairs two queued players, numbers each action (seq) and sends it to both. It knows no game rules.
// Minimal WebSocket (text frames only, no fragments) so the repo needs no new dependency.
import http from 'node:http';
import crypto from 'node:crypto';
import { createHandler, isLeaderboardPath } from './src/leaderboard/handler.js';
import { createMemoryStore, createMongoStore } from './src/leaderboard/store.js';

const PORT = Number(process.env.PORT || 8787);
// Leaderboard store: memory (lost on restart) until MongoDB is connected, when MONGODB_URI is set. The port opens at once:
// a slow or wrong database address never holds Battle up. Rows posted before the switch stay in memory and are lost.
let current = createMemoryStore();
const store = { submit: entry => current.submit(entry), board: (...args) => current.board(...args), remove: id => current.remove(id) };
if (process.env.MONGODB_URI) {
  createMongoStore(process.env.MONGODB_URI).then(
    mongo => { current = mongo; console.log("leaderboard: MongoDB"); },
    error => console.log("leaderboard: MongoDB failed, staying on memory:", error.message));
} else console.log("leaderboard: memory");
const leaderboard = createHandler({ store, allowedOrigin: process.env.ALLOWED_ORIGIN || "*" });
const players = new Map(); // socket -> { id, name, matchId }
const matches = new Map(); // matchId -> { sockets: [host, guest], seq }
const waiting = new Map(); // mode -> the socket waiting for an opponent in that queue
let nextId = 1;

const frame = text => {
  const body = Buffer.from(text);
  const n = body.length;
  const head = n < 126 ? Buffer.from([0x81, n]) : Buffer.from([0x81, 126, n >> 8, n & 255]);
  return Buffer.concat([head, body]);
};
const send = (socket, type, payload = {}, extra = {}) => {
  if (socket.destroyed) return;
  socket.write(frame(JSON.stringify({ v: 1, game: 'sudoku', type, payload, ...extra })));
  console.log('  ->', players.get(socket)?.name, type, JSON.stringify(payload));
};

const endMatch = (matchId, reason, result) => {
  const match = matches.get(matchId);
  if (!match) return;
  matches.delete(matchId);
  for (const s of match.sockets) { const p = players.get(s); if (p) p.matchId = null; send(s, 'match.end', { result, reason }, { matchId }); }
};

const handle = (socket, message) => {
  const player = players.get(socket);
  console.log('<-', player.name, message.type, JSON.stringify(message.payload));
  switch (message.type) {
    case 'hello':
      player.name = `${message.payload.name}#${player.id}`;
      send(socket, 'hello.ok', { playerId: `p${player.id}` });
      break;
    case 'queue.join': {
      // One queue per mode, so a demo tab and Battle never meet.
      const mode = String(message.payload?.mode ?? '');
      const other = waiting.get(mode);
      if (other && other !== socket && !other.destroyed) {
        const matchId = `m${nextId++}`;
        const sockets = [other, socket];
        matches.set(matchId, { sockets, seq: 0 });
        sockets.forEach((s, i) => { players.get(s).matchId = matchId; send(s, 'match.found', { matchId, opponent: { name: players.get(sockets[1 - i]).name }, host: i === 0 }, { matchId }); });
        waiting.delete(mode);
      } else { waiting.set(mode, socket); send(socket, 'queue.waiting'); }
      break;
    }
    case 'queue.leave': for (const [mode, s] of waiting) if (s === socket) waiting.delete(mode); break;
    case 'match.action': {
      const match = matches.get(player.matchId);
      if (!match) break;
      const seq = ++match.seq;
      // A cursor is for the other player only: the sender already knows where it is.
      const targets = message.payload?.cursor ? match.sockets.filter(s => s !== socket) : match.sockets;
      targets.forEach(s => send(s, 'match.event', { from: player.name, action: message.payload }, { matchId: player.matchId, seq }));
      break;
    }
    case 'match.result': endMatch(player.matchId, 'normal', 'draw'); break;
    case 'match.leave': endMatch(player.matchId, 'forfeit', 'win'); break;
    case 'ping': send(socket, 'pong'); break;
  }
};

const readFrames = (socket, buffer) => {
  while (buffer.length >= 2) {
    const opcode = buffer[0] & 15;
    let length = buffer[1] & 127, offset = 2;
    if (length === 126) { if (buffer.length < 4) break; length = buffer.readUInt16BE(2); offset = 4; }
    else if (length === 127) { socket.destroy(); return Buffer.alloc(0); } // too big for this fake
    if (buffer.length < offset + 4 + length) break;
    const mask = buffer.subarray(offset, offset + 4);
    const data = Buffer.from(buffer.subarray(offset + 4, offset + 4 + length).map((b, i) => b ^ mask[i % 4]));
    buffer = buffer.subarray(offset + 4 + length);
    if (opcode === 8) { socket.end(); break; }
    if (opcode === 1) { try { handle(socket, JSON.parse(data.toString())); } catch (error) { console.log('bad message', error.message); } }
  }
  return buffer;
};

http.createServer((req, res) => {
  if (isLeaderboardPath(req.url)) return leaderboard(req, res);
  res.writeHead(req.url === '/' ? 200 : 404); res.end(req.url === '/' ? 'ok' : '');
}).on('upgrade', (req, socket) => {
  const accept = crypto.createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  players.set(socket, { id: nextId++, name: 'anon', matchId: null });
  console.log('connected');
  let buffer = Buffer.alloc(0);
  socket.on('data', chunk => { buffer = readFrames(socket, Buffer.concat([buffer, chunk])); });
  socket.on('close', () => {
    const p = players.get(socket);
    for (const [mode, s] of waiting) if (s === socket) waiting.delete(mode);
    if (p?.matchId) endMatch(p.matchId, 'forfeit', 'win');
    players.delete(socket);
    console.log('closed', p?.name);
  });
  socket.on('error', () => socket.destroy());
}).listen(PORT, () => console.log(`fake online server on ws://localhost:${PORT}/ws`));
