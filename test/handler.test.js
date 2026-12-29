import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createHandler } from '../src/leaderboard/handler.js';
import { createRateLimiter } from '../src/leaderboard/rateLimit.js';
import { createMemoryStore } from '../src/leaderboard/store.js';
import { StoreUnavailable } from '../src/leaderboard/connect.js';

const req = (xff) => ({ headers: xff ? { 'x-forwarded-for': xff } : {}, socket: { remoteAddress: '10.0.0.1' } });
test('a forged left part does not reset the limit', () => {
  const tooMany = createRateLimiter({ limit: 2 });
  assert.equal(tooMany(req('1.1.1.1, 9.9.9.9')), false);
  assert.equal(tooMany(req('2.2.2.2, 9.9.9.9')), false);
  assert.equal(tooMany(req('3.3.3.3, 9.9.9.9')), true);
});

const serve = async (t, store = createMemoryStore()) => {
  const server = http.createServer(createHandler({ store })).listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => server.close());
  return `http://localhost:${server.address().port}`;
};
const score = { game: 'sudoku', board: '9', score: 10, time: 5, name: 'n', deviceId: 'd1' };
const post = (url, body) => fetch(`${url}/api/v1/scores`, { method: 'POST', body });

test('route statuses', async (t) => {
  const url = await serve(t);
  assert.equal((await post(url, JSON.stringify(score))).status, 201);
  assert.equal((await post(url, '{')).status, 400);
  assert.equal((await post(url, 'x'.repeat(3000))).status, 413);
  assert.equal((await fetch(`${url}/api/v1/leaderboard/sudoku/8`)).status, 404);
  assert.equal((await fetch(`${url}/api/v1/scores`, { method: 'DELETE' })).status, 400);
});

test('database down answers 503', async (t) => {
  const url = await serve(t, {
    submit: async () => {
      throw new StoreUnavailable();
    },
  });
  assert.equal((await post(url, JSON.stringify(score))).status, 503);
});

test('a database lost after connecting answers 503', async (t) => {
  const lost = Object.assign(new Error('gone'), { name: 'MongoNetworkTimeoutError' });
  const url = await serve(t, {
    submit: async () => {
      throw lost;
    },
  });
  assert.equal((await post(url, JSON.stringify(score))).status, 503);
});
