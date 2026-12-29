import test from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryStore } from '../src/leaderboard/store.js';

test('order, best row kept, remove', async () => {
  const s = createMemoryStore();
  const post = (deviceId, score, time) => s.submit({ board: '9', deviceId, name: deviceId, score, time });
  await post('a', 10, 50);
  await post('b', 10, 40);
  await post('c', 20, 99);
  await post('a', 5, 1);
  const board = await s.board('9', 'a', 2);
  assert.deepEqual(
    board.top.map((r) => r.name),
    ['c', 'b'],
  );
  assert.deepEqual(board.you, { rank: 3, name: 'a', score: 10, time: 50 });
  assert.equal(await s.remove('a'), 1);
});
