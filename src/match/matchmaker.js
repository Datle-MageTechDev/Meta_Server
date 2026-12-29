// Pairs two queued players, numbers each action (seq) and relays it to both. It knows no game rules and no sockets.
import { nameMaxLength } from '../leaderboard/validate.js';
import { GAME, PROTOCOL_VERSION } from '../protocol.js';

const isObject = (value) => !!value && typeof value === 'object' && !Array.isArray(value);

export const createMatchmaker = ({ send, log = { info() {} } }) => {
  const players = new Map(); // conn -> { id, name, matchId }
  const matches = new Map(); // matchId -> { conns: [host, guest], seq }
  const waiting = new Map(); // mode -> the conn waiting for an opponent in that queue
  let nextId = 1;

  const leaveQueues = (conn) => {
    for (const [mode, c] of waiting) if (c === conn) waiting.delete(mode);
  };

  const endMatch = (matchId, reason, result) => {
    const match = matches.get(matchId);
    if (!match) return;
    matches.delete(matchId);
    log.info('match ended', { matchId, reason });
    for (const c of match.conns) {
      const player = players.get(c);
      if (player) player.matchId = null;
      send(c, 'match.end', { result, reason }, { matchId });
    }
  };

  const join = (conn, player, mode) => {
    if (player.matchId) return;
    leaveQueues(conn);
    const other = waiting.get(mode);
    if (!other) {
      waiting.set(mode, conn);
      send(conn, 'queue.waiting', {}, {});
      return;
    }
    waiting.delete(mode);
    const matchId = `m${nextId++}`;
    const conns = [other, conn];
    matches.set(matchId, { conns, seq: 0 });
    log.info('match started', { matchId, mode: mode.slice(0, 32) });
    conns.forEach((c, i) => {
      players.get(c).matchId = matchId;
      send(
        c,
        'match.found',
        { matchId, opponent: { name: players.get(conns[1 - i]).name }, host: i === 0 },
        { matchId },
      );
    });
  };

  return {
    stats: () => ({ players: players.size, matches: matches.size, waiting: waiting.size }),
    connect(conn) {
      const id = nextId++;
      players.set(conn, { id, name: `Player#${id}`, matchId: null });
    },
    message(conn, data) {
      const player = players.get(conn);
      if (!player || !data || typeof data !== 'object') return;
      if (data.v !== PROTOCOL_VERSION || data.game !== GAME) {
        send(conn, 'error', { code: 'bad_envelope', message: 'unsupported version or game' }, {});
        return;
      }
      const { type, payload } = data;
      switch (type) {
        case 'hello': {
          const name = typeof payload?.name === 'string' ? payload.name.slice(0, nameMaxLength) : '';
          player.name = `${name || 'Player'}#${player.id}`;
          send(conn, 'hello.ok', { playerId: `p${player.id}` }, {});
          break;
        }
        // One queue per mode, so a demo tab and Battle never meet.
        case 'queue.join':
          join(conn, player, String(payload?.mode ?? ''));
          break;
        case 'queue.leave':
          leaveQueues(conn);
          break;
        case 'match.action': {
          const match = matches.get(player.matchId);
          if (!match || !isObject(payload)) break;
          const seq = ++match.seq;
          // A cursor is for the other player only: the sender already knows where it is.
          const targets = payload.cursor ? match.conns.filter((c) => c !== conn) : match.conns;
          for (const c of targets)
            send(c, 'match.event', { from: player.name, action: payload }, { matchId: player.matchId, seq });
          break;
        }
        case 'match.result':
          endMatch(player.matchId, 'normal', 'draw');
          break;
        case 'match.leave':
          endMatch(player.matchId, 'forfeit', 'win');
          break;
        case 'ping':
          send(conn, 'pong', {}, {});
          break;
      }
    },
    disconnect(conn) {
      const player = players.get(conn);
      if (!player) return;
      leaveQueues(conn);
      players.delete(conn); // first, so the gone player is not counted in the match end
      if (player.matchId) endMatch(player.matchId, 'forfeit', 'win');
    },
  };
};
