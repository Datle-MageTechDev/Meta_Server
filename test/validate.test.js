import test from 'node:test';
import assert from 'node:assert/strict';
import { parseScore } from '../src/leaderboard/validate.js';

const good = { game: 'sudoku', board: '9', score: 10, time: 5, name: '  abcdefghijklmnopqrs  ', deviceId: 'd1' };
test('parseScore trims and cuts the name', () => assert.equal(parseScore(good).value.name, 'abcdefghijklmnop'));
test('parseScore rejects bad input', () => {
  for (const bad of [
    null,
    [],
    { ...good, board: 9 },
    { ...good, score: -1 },
    { ...good, time: 1.5 },
    { ...good, deviceId: '' },
  ])
    assert.equal(parseScore(bad).ok, false);
});
