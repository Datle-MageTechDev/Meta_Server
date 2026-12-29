import test from 'node:test';
import assert from 'node:assert/strict';
import { createMatchmaker } from '../src/match/matchmaker.js';

const setup = () => {
  const out = [];
  const mm = createMatchmaker({ send: (conn, type, payload, extra) => out.push({ conn, type, payload, extra }) });
  const join = (name, mode = 'battle') => {
    const c = { name };
    mm.connect(c);
    mm.message(c, { ...env, type: 'hello', payload: { name } });
    mm.message(c, { ...env, type: 'queue.join', payload: { mode } });
    return c;
  };
  const got = (conn, type) => out.filter((m) => m.conn === conn && m.type === type);
  return { mm, out, join, got };
};
const env = { v: 1, game: 'sudoku' };
const again = { ...env, type: 'queue.join', payload: { mode: 'battle' } };

test('pairs two players, first is host', () => {
  const { join, got } = setup();
  const a = join('a'),
    b = join('b');
  assert.equal(got(a, 'match.found')[0].payload.host, true);
  assert.equal(got(b, 'match.found')[0].payload.host, false);
});
test('actions are numbered; a cursor goes to the opponent only', () => {
  const { mm, join, got } = setup();
  const a = join('a'),
    b = join('b');
  mm.message(a, { ...env, type: 'match.action', payload: { move: 1 } });
  mm.message(a, { ...env, type: 'match.action', payload: { cursor: { box: 0 } } });
  assert.deepEqual(
    got(a, 'match.event').map((m) => m.extra.seq),
    [1],
  );
  assert.deepEqual(
    got(b, 'match.event').map((m) => m.extra.seq),
    [1, 2],
  );
});
test('one queue per player', () => {
  const { mm, join, got } = setup();
  const a = join('a', 'x');
  mm.message(a, { ...env, type: 'queue.join', payload: { mode: 'y' } });
  const b = join('b', 'x');
  assert.equal(got(b, 'match.found').length, 0);
});
test('no second match while in one', () => {
  const { mm, join, got } = setup();
  const a = join('a');
  join('b');
  mm.message(a, again);
  const c = join('c');
  assert.equal(got(c, 'match.found').length, 0);
});
test('disconnect forfeits, waiting ghost is removed', () => {
  const { mm, join, got } = setup();
  const a = join('a'),
    b = join('b');
  mm.disconnect(a);
  assert.deepEqual(got(b, 'match.end')[0].payload, { result: 'win', reason: 'forfeit' });
  const c = join('c');
  mm.disconnect(c);
  const d = join('d');
  assert.equal(got(d, 'match.found').length, 0);
});
test('leave then queue again gives a new match', () => {
  const { mm, join, got } = setup();
  const a = join('a'),
    b = join('b');
  mm.message(a, { ...env, type: 'match.leave' });
  mm.message(a, again);
  const c = join('c');
  assert.equal(got(c, 'match.found').length, 1);
  assert.equal(got(b, 'match.end').length, 1);
});
test('junk is ignored and the name is capped', () => {
  const { mm, join, got } = setup();
  const a = join('a');
  for (const junk of [null, 5, 'x', {}, { ...env, type: 'hello' }, { ...env, type: 'queue.join' }])
    assert.doesNotThrow(() => mm.message(a, junk));
  join('abcdefghijklmnopqrs');
  const c = join('c');
  assert.match(got(c, 'match.found')[0].payload.opponent.name, /^abcdefghijklmnop#\d+$/);
});
