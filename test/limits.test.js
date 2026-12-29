import test from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { createServer } from '../src/server.js';
import { createMemoryStore } from '../src/leaderboard/store.js';
import { loadConfig } from '../src/config.js';

const serve = async (t, options = {}) => {
  const server = createServer({ store: createMemoryStore(), ...options }).listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  const clients = [];
  t.after(() => {
    for (const c of clients) c.terminate();
    server.close();
  });
  // Resolves to the open socket, or to the HTTP status that refused it.
  return (headers = {}) =>
    new Promise((resolve) => {
      const ws = new WebSocket(`ws://localhost:${server.address().port}/ws`, { headers });
      clients.push(ws);
      ws.inbox = [];
      ws.on('message', (data) => ws.inbox.push(JSON.parse(data)));
      ws.on('error', () => {});
      ws.on('open', () => resolve(ws));
      ws.on('unexpected-response', (request, response) => resolve(response.statusCode));
    });
};
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const send = (ws, type, payload = {}, extra = {}) =>
  ws.send(JSON.stringify({ v: 1, game: 'sudoku', type, payload, ...extra }));
const types = (ws) => ws.inbox.map((m) => m.type);

test('origin: wrong one refused, right one and none accepted, trailing slash ignored', { timeout: 5000 }, async (t) => {
  const connect = await serve(t, { allowedOrigin: 'https://game.example/' });
  assert.equal(await connect({ Origin: 'https://evil.example' }), 403);
  assert.equal(typeof (await connect({ Origin: 'https://game.example' })), 'object');
  assert.equal(typeof (await connect()), 'object');
});
test('connections per address are capped and freed on close', { timeout: 5000 }, async (t) => {
  const connect = await serve(t, { maxPerAddress: 2 });
  const first = await connect();
  await connect();
  assert.equal(await connect(), 429);
  first.close();
  await wait(100);
  assert.equal(typeof (await connect()), 'object');
});
test('total connections are capped', { timeout: 5000 }, async (t) => {
  const connect = await serve(t, { maxConnections: 1 });
  await connect();
  assert.equal(await connect(), 503);
});
test('a burst within the bucket is fine, a flood is cut', { timeout: 5000 }, async (t) => {
  const connect = await serve(t);
  const calm = await connect();
  for (let i = 0; i < 100; i++) send(calm, 'ping'); // a 10 s stall delivered at once
  await wait(200);
  assert.equal(calm.readyState, calm.OPEN);
  const flood = await connect();
  const closed = new Promise((resolve) => flood.once('close', resolve));
  for (let i = 0; i < 1000; i++) send(flood, 'ping');
  assert.equal(await closed, 1008);
});
test('another version or game gets an error and is not handled', { timeout: 5000 }, async (t) => {
  const connect = await serve(t);
  const ws = await connect();
  send(ws, 'hello', { name: 'n' }, { v: 2 });
  send(ws, 'hello', { name: 'n' }, { game: '8ball' });
  await wait(100);
  assert.deepEqual(types(ws), ['error', 'error']);
  assert.equal(ws.inbox[0].payload.code, 'bad_envelope');
});
test('an action that is not an object reaches nobody', { timeout: 5000 }, async (t) => {
  const connect = await serve(t);
  const a = await connect(),
    b = await connect();
  for (const ws of [a, b]) send(ws, 'queue.join', { mode: 'battle' });
  await wait(100);
  send(a, 'match.action', 5);
  send(a, 'match.action', [1]);
  await wait(100);
  assert.ok(!types(b).includes('match.event'));
});

test(
  'no per-address cap until it is set: a wrong proxy count must not lock players out',
  { timeout: 5000 },
  async (t) => {
    const connect = await serve(t);
    for (let i = 0; i < 21; i++) assert.equal(typeof (await connect()), 'object');
  },
);
test('a trailing slash in the origin does not reach the REST header', { timeout: 5000 }, async (t) => {
  const server = createServer({ store: createMemoryStore(), allowedOrigin: 'https://game.example/' }).listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => server.close());
  const response = await fetch(`http://localhost:${server.address().port}/health`);
  assert.equal(response.headers.get('access-control-allow-origin'), 'https://game.example');
});
test('a mistyped limit falls back to the default', () => {
  assert.equal(loadConfig({ MAX_CONNECTIONS: 'abc' }).maxConnections, 500);
  assert.equal(loadConfig({}).maxPerAddress, 500);
  assert.equal(loadConfig({ MAX_PER_ADDRESS: '20' }).maxPerAddress, 20);
});
