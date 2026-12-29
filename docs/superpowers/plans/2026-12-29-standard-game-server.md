# Standard Game Server Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn this temporary Sudoku Lens server into a clean, tested game server repo, and fix the audit findings, without any client change.

**Architecture:** One Node process. `src/match/` holds matchmaking as pure logic (no sockets) plus a thin `ws` layer; `src/leaderboard/` holds the REST routes and stores; `src/index.js` only boots. No controllers/services/models layers.

**Tech Stack:** Node >= 20.19, plain JavaScript (ES modules), `ws`, `mongodb`, `node:test`.

**Spec:** `README.md` (routes, env, deploy) and `../META_Sudoku/docs/online-protocol.md` (wire protocol).

## Global Constraints

- Node `>=20.19.0` (required by `mongodb` 7).
- Runtime dependencies: exactly `mongodb` and `ws`. No dev dependencies.
- The wire protocol does not change: WebSocket path `/ws`, envelope `{ v: 1, game: 'sudoku', type, payload, matchId?, seq? }`, REST paths, status codes and bodies as in the spec. New status: `503 {error:'unavailable'}` when the database is configured but unreachable.
- `npm install` + `npm start` stays the Render build/start command.
- Out of scope: reconnect, server-side game rules or anti-cheat, `match.state`, storing `match.result`, other games' leaderboards, TypeScript, Docker, linter.

## Target Layout

```
src/
  index.js                 boot: config, store, listen, shutdown
  config.js                env -> config object
  server.js                createServer(): HTTP routes + WebSocket
  match/matchmaker.js      queues and matches, no I/O
  match/socket.js          ws <-> matchmaker, idle timeout
  leaderboard/handler.js   REST routes
  leaderboard/rateLimit.js per-address write limit
  leaderboard/store.js     memory and Mongo stores
  leaderboard/connect.js   store that connects and retries
  leaderboard/validate.js  input checks
test/*.test.js
.github/workflows/test.yml
```

## Review Focus

1. A WebSocket message that is `null`, a number, bad JSON or has no `payload`: ignored, connection stays, process stays up (Task 3, Task 4).
2. A player leaves a match and queues again at once: gets a fresh match, old opponent is not affected twice (Task 3).
3. A binary frame or an oversized frame: that connection is ignored or closed, others keep playing (Task 4).
4. A request arrives while the database is still connecting after a cold start: it waits, then succeeds (Task 5).
5. Deploy restarts the process: it exits promptly on `SIGTERM` (Task 6).

---

### Task 0: Branch and save current work

- [ ] **Step 1:** `git checkout -b standard-server`
- [ ] **Step 2:** The working tree has uncommitted changes in `server.mjs`, `leaderboard/handler.js`, `leaderboard/store.js`. They are part of the base: `git add server.mjs leaderboard docs && git commit -m "fix: rate limit, memory cap, non-blocking database connect"`

### Task 1: Move leaderboard under `src/`, add tests

**Files:**
- Move: `leaderboard/` -> `src/leaderboard/` (`git mv`)
- Modify: `server.mjs` (two import paths), `package.json`
- Test: `test/validate.test.js`, `test/store.test.js`

**Interfaces:**
- Consumes: existing `parseScore(body)`, `createMemoryStore()`.
- Produces: same exports, new paths. `npm test` runs `node --test`.

- [ ] **Step 1:** Set `"engines": { "node": ">=20.19.0" }` and script `"test": "node --test"`.
- [ ] **Step 2:** Move the folder, fix the imports.
- [ ] **Step 3:** Write the tests (they pin current behaviour, so they pass at once).

```js
// validate.test.js
const good = { game: 'sudoku', board: '9', score: 10, time: 5, name: '  abcdefghijklmnopqrs  ', deviceId: 'd1' };
test('parseScore trims and cuts the name', () => assert.equal(parseScore(good).value.name, 'abcdefghijklmnop'));
test('parseScore rejects bad input', () => {
  for (const bad of [null, [], { ...good, board: 9 }, { ...good, score: -1 }, { ...good, time: 1.5 }, { ...good, deviceId: '' }])
    assert.equal(parseScore(bad).ok, false);
});
// store.test.js
test('order, best row kept, remove', async () => {
  const s = createMemoryStore();
  const post = (deviceId, score, time) => s.submit({ board: '9', deviceId, name: deviceId, score, time });
  await post('a', 10, 50); await post('b', 10, 40); await post('c', 20, 99); await post('a', 5, 1);
  const board = await s.board('9', 'a', 2);
  assert.deepEqual(board.top.map(r => r.name), ['c', 'b']);
  assert.deepEqual(board.you, { rank: 3, name: 'a', score: 10, time: 50 });
  assert.equal(await s.remove('a'), 1);
});
```

- [ ] **Step 4:** `npm test` -> all pass. `npm start`, then `curl localhost:8787/health` -> `{"ok":true}`.
- [ ] **Step 5:** `git commit -m "refactor: move leaderboard under src, add tests"`

### Task 2: Rate limit that cannot be spoofed

**Files:**
- Create: `src/leaderboard/rateLimit.js`, `test/handler.test.js`
- Modify: `src/leaderboard/handler.js`

**Interfaces:**
- Produces: `createRateLimiter({ limit = 30, windowMs = 60000, proxyHops = 1 } = {}) => (request) => boolean` (true = refuse). `createHandler({ store, allowedOrigin = '*', maxBody = 2048, tooMany = createRateLimiter() })`.

Address rule: with `proxyHops = n > 0`, take the n-th entry **from the right** of `x-forwarded-for`; if the header is missing or too short, or `n = 0`, use `request.socket.remoteAddress`.

- [ ] **Step 1: Failing test**

```js
const req = xff => ({ headers: xff ? { 'x-forwarded-for': xff } : {}, socket: { remoteAddress: '10.0.0.1' } });
test('a forged left part does not reset the limit', () => {
  const tooMany = createRateLimiter({ limit: 2 });
  assert.equal(tooMany(req('1.1.1.1, 9.9.9.9')), false);
  assert.equal(tooMany(req('2.2.2.2, 9.9.9.9')), false);
  assert.equal(tooMany(req('3.3.3.3, 9.9.9.9')), true);
});
```

Also in this file, start `createHandler({ store: createMemoryStore() })` on port 0 and assert: POST good score -> 201; POST `"{"` -> 400; POST 3000 bytes -> 413; GET board `8` -> 404; DELETE without `deviceId` -> 400.

- [ ] **Step 2:** `npm test` -> FAIL, `rateLimit.js` not found.
- [ ] **Step 3:** Move the limiter out of `handler.js` into `rateLimit.js` (map owned by each limiter, keep the sweep above 10000 entries).
- [ ] **Step 4:** `npm test` -> PASS.
- [ ] **Step 5:** `git commit -m "fix: rate limit by the proxy-written address"`

### Task 3: Matchmaker as pure logic

**Files:**
- Create: `src/match/matchmaker.js`, `test/matchmaker.test.js`

**Interfaces:**
- Produces: `createMatchmaker({ send }) => { connect(conn), message(conn, data), disconnect(conn) }`. `conn` is any object used as a key. `data` is the parsed JSON (any type). `send(conn, type, payload, extra)` where `extra` is `{}`, `{matchId}` or `{matchId, seq}`.
- Consumes: nameMaxLength from `../leaderboard/validate.js`.

Behaviour is that of `handle` and `endMatch` in `server.mjs`, with these changes:
- `queue.join` is ignored while the player is in a match.
- `queue.join` first removes the player from any queue (one queue per player).
- `hello` name: a string cut to 16 characters, else `Player`; then `#<id>` as now. Missing payload must not throw.
- `data` that is not an object is ignored.
- Cursor actions still go to the opponent only; `match.result` still ends with `draw`/`normal`; leave and disconnect still end with `win`/`forfeit`.

- [ ] **Step 1: Failing tests**

```js
const setup = () => {
  const out = [];
  const mm = createMatchmaker({ send: (conn, type, payload, extra) => out.push({ conn, type, payload, extra }) });
  const join = (name, mode = 'battle') => { const c = { name }; mm.connect(c); mm.message(c, { type: 'hello', payload: { name } }); mm.message(c, { type: 'queue.join', payload: { mode } }); return c; };
  const got = (conn, type) => out.filter(m => m.conn === conn && m.type === type);
  return { mm, out, join, got };
};
test('pairs two players, first is host', () => {
  const { join, got } = setup(); const a = join('a'), b = join('b');
  assert.equal(got(a, 'match.found')[0].payload.host, true);
  assert.equal(got(b, 'match.found')[0].payload.host, false);
});
test('one queue per player', () => {
  const { mm, join, got } = setup(); const a = join('a', 'x'); mm.message(a, { type: 'queue.join', payload: { mode: 'y' } });
  const b = join('b', 'x');
  assert.equal(got(b, 'match.found').length, 0);
});
test('no second match while in one', () => {
  const { mm, join, got } = setup(); const a = join('a'); join('b');
  mm.message(a, { type: 'queue.join', payload: { mode: 'battle' } });
  const c = join('c');
  assert.equal(got(c, 'match.found').length, 0);
});
test('disconnect forfeits, waiting ghost is removed', () => {
  const { mm, join, got } = setup(); const a = join('a'), b = join('b'); mm.disconnect(a);
  assert.deepEqual(got(b, 'match.end')[0].payload, { result: 'win', reason: 'forfeit' });
  const c = join('c'); mm.disconnect(c); const d = join('d');
  assert.equal(got(d, 'match.found').length, 0);
});
test('leave then queue again gives a new match', () => {
  const { mm, join, got } = setup(); const a = join('a'), b = join('b');
  mm.message(a, { type: 'match.leave' }); mm.message(a, { type: 'queue.join', payload: { mode: 'battle' } }); const c = join('c');
  assert.equal(got(c, 'match.found').length, 1);
  assert.equal(got(b, 'match.end').length, 1);
});
test('junk is ignored', () => {
  const { mm, join } = setup(); const a = join('a');
  for (const junk of [null, 5, 'x', {}, { type: 'hello' }]) assert.doesNotThrow(() => mm.message(a, junk));
});
```

- [ ] **Step 2:** `npm test` -> FAIL, module not found.
- [ ] **Step 3:** Implement. State (`players`, `matches`, `waiting`, `nextId`) lives inside the factory. No per-message logging.
- [ ] **Step 4:** `npm test` -> PASS.
- [ ] **Step 5:** `git commit -m "feat: matchmaker as a tested module"`

### Task 4: `ws` transport, server factory, boot

**Files:**
- Create: `src/match/socket.js`, `src/server.js`, `src/config.js`, `src/index.js`, `test/server.test.js`
- Delete: `server.mjs`
- Modify: `package.json` (`"main"`/`start`: `node src/index.js`; `npm install ws@^8`)

**Interfaces:**
- Consumes: `createMatchmaker`, `createHandler`, `isLeaderboardPath`, `createRateLimiter`.
- Produces:
  - `attachSockets(httpServer, { idleTimeoutMs = 45000 } = {}) => WebSocketServer` (path `/ws`, `maxPayload: 16384`).
  - `createServer({ store, allowedOrigin = '*', proxyHops = 1, idleTimeoutMs } = {}) => http.Server` (not listening; `GET /` -> 200 `ok`).
  - `loadConfig(env = process.env) => { port, mongoUri, allowedOrigin, proxyHops }` from `PORT` (8787), `MONGODB_URI` (''), `ALLOWED_ORIGIN` ('*'), `TRUSTED_PROXY_HOPS` (1).

The client pings every 15 s, so a connection with no message for `idleTimeoutMs` is terminated; that runs the disconnect path and removes ghosts. Outgoing envelope is `{ v: 1, game: 'sudoku', type, payload, ...extra }`, sent only when the socket is open. Each connection needs an `error` listener (an oversized frame emits one; without a listener the process dies). `index.js` calls `process.loadEnvFile()` inside `try {}` before `loadConfig()`, so `.env` works locally and its absence is fine.

- [ ] **Step 1: Failing test** (`createServer({ store: createMemoryStore(), idleTimeoutMs: 200 })` on port 0, `ws` clients)

Assert, one `test` each:
- `GET /` -> `ok`; `GET /health` -> `{"ok":true}`.
- two clients `hello` + `queue.join` both receive `match.found` with `v: 1`, `game: 'sudoku'`, same `matchId`.
- a `match.action` reaches both with `seq: 1`.
- a silent client is closed by the server within 1 s, its opponent receives `match.end`.
- sending `'{'`, a binary frame, then a 20000-byte text frame: that socket closes, and a new client still gets `hello.ok`.

- [ ] **Step 2:** `npm test` -> FAIL, `server.js` not found.
- [ ] **Step 3:** Implement the four files, delete `server.mjs`. Keep the store selection from `server.mjs` in `index.js` as is (Task 5 replaces it).
- [ ] **Step 4:** `npm test` -> PASS. `npm start`, `curl localhost:8787/` -> `ok`.
- [ ] **Step 5:** `git commit -m "feat: ws transport with idle timeout, split server"`

### Task 5: Database that reconnects, never pretends

**Files:**
- Create: `src/leaderboard/connect.js`, `test/connect.test.js`
- Modify: `src/leaderboard/handler.js`, `src/leaderboard/store.js`, `src/index.js`

**Interfaces:**
- Produces: `class StoreUnavailable extends Error` and `createReconnectingStore({ connect, retryMs = 30000, log = console.log }) => store` with `submit`, `board`, `remove`, `close`. `connect: () => Promise<Store>`.
- Calls made while a connect attempt is running wait for it. After a failed attempt they reject with `StoreUnavailable` until a retry succeeds. The retry timer is `unref()`ed.
- Handler: `StoreUnavailable` -> `503 {error:'unavailable'}`.
- `createMongoStore` closes its client before rethrowing a failed connect or index step.
- `index.js`: `mongoUri` set -> reconnecting store; empty -> memory store. No memory fallback when a URI is set.

- [ ] **Step 1: Failing test**

```js
const item = { board: '9', deviceId: 'd', name: 'n', score: 1, time: 1 };
test('a call during the first connect waits', async () => {
  let done; const s = createReconnectingStore({ connect: () => new Promise(r => { done = r; }), log() {} });
  const p = s.submit(item); done(createMemoryStore()); await p;
  assert.equal((await s.board('9', 'd', 1)).you.rank, 1);
});
test('fails loud, then recovers', async () => {
  let n = 0;
  const s = createReconnectingStore({ retryMs: 20, log() {}, connect: async () => { if (!n++) throw new Error('down'); return createMemoryStore(); } });
  await assert.rejects(s.submit(item), StoreUnavailable);
  await new Promise(r => setTimeout(r, 60));
  await s.submit(item);
});
```

Add to `handler.test.js`: a store whose `submit` throws `new StoreUnavailable()` -> POST answers 503.

- [ ] **Step 2:** `npm test` -> FAIL, `connect.js` not found.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `npm test` -> PASS.
- [ ] **Step 5:** `git commit -m "fix: retry the database, answer 503 while down"`

### Task 6: Shutdown, CI, docs

**Files:**
- Create: `.github/workflows/test.yml`
- Modify: `src/index.js`, `README.md`, `.env.example`

- [ ] **Step 1:** `index.js`: on `SIGTERM`/`SIGINT` close WebSocket clients with code 1001, close the HTTP server and the store, exit 0; force exit after 5 s (`unref()`ed timer).
- [ ] **Step 2:** Workflow: on `push` and `pull_request`, matrix Node 20 and 24, `npm ci`, `npm test`.
- [ ] **Step 3:** README: layout tree, `npm test`, 503 behaviour, `TRUSTED_PROXY_HOPS`; drop "Temporary" and the "copy of META_Sudoku_Server" line (this repo is now the source). Add `TRUSTED_PROXY_HOPS=1` to `.env.example`.
- [ ] **Step 4:** `npm test` -> PASS. `npm start`, Ctrl+C -> process exits at once.
- [ ] **Step 5:** `git commit -m "chore: graceful shutdown, CI, docs"`

### After deploy (manual, by the repo owner)

- [ ] On Render, log `x-forwarded-for` once from a known device. Set `TRUSTED_PROXY_HOPS` to the position, counted from the right, that shows that device's public IP. Remove the log.
- [ ] Play one Battle match on two devices and open the leaderboard.
