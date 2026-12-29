import test from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { createServer } from '../src/server.js';
import { createMemoryStore } from '../src/leaderboard/store.js';

const serve = async (t, options = {}) => {
  const server = createServer({ store: createMemoryStore(), ...options }).listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  const clients = [];
  t.after(() => {
    for (const c of clients) c.ws.terminate();
    server.close();
  });
  const host = `localhost:${server.address().port}`;
  const client = async (options) => {
    const ws = new WebSocket(`ws://${host}/ws`, options);
    const inbox = [],
      waiters = [];
    ws.on('message', (data) => {
      inbox.push(JSON.parse(data));
      waiters.splice(0).forEach((w) => w());
    });
    const next = async (type) => {
      for (;;) {
        const i = inbox.findIndex((m) => m.type === type);
        if (i >= 0) return inbox.splice(i, 1)[0];
        await new Promise((resolve) => waiters.push(resolve));
      }
    };
    const send = (type, payload = {}) => ws.send(JSON.stringify({ v: 1, game: 'sudoku', type, payload }));
    const c = { ws, send, next };
    clients.push(c);
    await new Promise((resolve, reject) => {
      ws.once('open', resolve);
      ws.once('error', reject);
    });
    return c;
  };
  const pair = async (options) => {
    const a = await client(options),
      b = await client();
    for (const c of [a, b]) {
      c.send('hello', { name: 'n' });
      await c.next('hello.ok');
    }
    a.send('queue.join', { mode: 'battle' });
    await a.next('queue.waiting');
    b.send('queue.join', { mode: 'battle' });
    return { a, b, found: [await a.next('match.found'), await b.next('match.found')] };
  };
  return { url: `http://${host}`, client, pair };
};

test('http: root and health', { timeout: 5000 }, async (t) => {
  const { url } = await serve(t);
  assert.equal(await (await fetch(url)).text(), 'ok');
  assert.equal((await (await fetch(`${url}/health`)).json()).ok, true);
  assert.equal((await fetch(`${url}/nope`)).status, 404);
});
test('pair and relay over the wire', { timeout: 5000 }, async (t) => {
  const { pair } = await serve(t);
  const {
    a,
    b,
    found: [fa, fb],
  } = await pair();
  assert.equal(fa.v, 1);
  assert.equal(fa.game, 'sudoku');
  assert.equal(fa.matchId, fb.matchId);
  a.send('match.action', { move: 1 });
  assert.equal((await a.next('match.event')).seq, 1);
  assert.equal((await b.next('match.event')).seq, 1);
});
test('a silent client is dropped and the opponent is told', { timeout: 5000 }, async (t) => {
  const { pair } = await serve(t, { idleTimeoutMs: 200 });
  const { a, b } = await pair({ autoPong: false });
  const keep = setInterval(() => b.send('ping'), 50);
  t.after(() => clearInterval(keep));
  await new Promise((resolve) => a.ws.once('close', resolve));
  assert.deepEqual((await b.next('match.end')).payload, { result: 'win', reason: 'forfeit' });
});
test('junk, binary and oversized frames do not take the server down', { timeout: 5000 }, async (t) => {
  const { client } = await serve(t);
  const bad = await client();
  bad.ws.on('error', () => {});
  const closed = new Promise((resolve) => bad.ws.once('close', resolve));
  bad.ws.send('{');
  bad.ws.send('null');
  bad.ws.send(Buffer.from([1, 2, 3]));
  bad.ws.send('x'.repeat(20000));
  assert.equal(await closed, 1009);
  const good = await client();
  good.send('hello', { name: 'n' });
  assert.ok(await good.next('hello.ok'));
});
test('a client that sends nothing but answers pings stays (hidden page)', { timeout: 5000 }, async (t) => {
  const { client } = await serve(t, { idleTimeoutMs: 200, pingMs: 50 });
  const quiet = await client();
  await new Promise((resolve) => setTimeout(resolve, 500));
  assert.equal(quiet.ws.readyState, quiet.ws.OPEN);
});
test('health reports the database and the matches', { timeout: 5000 }, async (t) => {
  const { url, pair } = await serve(t);
  await pair();
  const health = await (await fetch(`${url}/health`)).json();
  assert.ok(health.uptimeSeconds >= 0);
  delete health.uptimeSeconds;
  assert.deepEqual(health, { ok: true, database: 'memory', players: 2, matches: 1, waiting: 0 });
});
