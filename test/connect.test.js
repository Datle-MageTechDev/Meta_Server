import test from 'node:test';
import assert from 'node:assert/strict';
import { createReconnectingStore, StoreUnavailable } from '../src/leaderboard/connect.js';
import { createMemoryStore } from '../src/leaderboard/store.js';

const item = { board: '9', deviceId: 'd', name: 'n', score: 1, time: 1 };
test('a call during the first connect waits', async () => {
  let done;
  const s = createReconnectingStore({
    connect: () =>
      new Promise((r) => {
        done = r;
      }),
    log() {},
  });
  const p = s.submit(item);
  done(createMemoryStore());
  await p;
  assert.equal((await s.board('9', 'd', 1)).you.rank, 1);
});
test('fails loud, then recovers', async () => {
  let n = 0;
  const s = createReconnectingStore({
    retryMs: 20,
    log() {},
    connect: async () => {
      if (!n++) throw new Error('down');
      return createMemoryStore();
    },
  });
  await assert.rejects(s.submit(item), StoreUnavailable);
  await new Promise((r) => setTimeout(r, 60));
  await s.submit(item);
});

test('status is down while still connecting, and does not wait', { timeout: 2000 }, async () => {
  const s = createReconnectingStore({ connect: () => new Promise(() => {}), log() {} });
  assert.equal(await s.status(), 'down');
});
