import { GAME } from '../protocol.js';

export const boards = ['4', '6', '9'];
export const nameMaxLength = 16;
export const deviceIdMaxLength = 64;
// shortcut: guessed caps, tune them against real top scores.
export const defaultLimits = { maxScore: 500000, maxTimeMs: 86400000 };

const isInt = (value, max) => Number.isInteger(value) && value >= 0 && value <= max;

export const isDeviceId = (value) =>
  typeof value === 'string' && value.length >= 1 && value.length <= deviceIdMaxLength;

/** Checks a POST /scores body. Returns { ok: true, value } or { ok: false, error }. */
export const parseScore = (body, limits = defaultLimits) => {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, error: 'body must be an object' };
  const { game, board, score, time, name, deviceId } = body;
  if (game !== GAME) return { ok: false, error: 'unknown game' };
  if (!boards.includes(board)) return { ok: false, error: 'unknown board' };
  if (!isInt(score, limits.maxScore)) return { ok: false, error: 'bad score' };
  if (!isInt(time, limits.maxTimeMs)) return { ok: false, error: 'bad time' };
  if (!isDeviceId(deviceId)) return { ok: false, error: 'bad deviceId' };
  const cleaned = typeof name === 'string' ? name.trim().slice(0, nameMaxLength) : '';
  return { ok: true, value: { board, deviceId, name: cleaned || 'Player', score, time } };
};
