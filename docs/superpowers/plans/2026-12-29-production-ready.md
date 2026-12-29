# Production Readiness Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the server safe against a hostile client, observable in operation, and readable, without any client change.

**Architecture:** Same layout. Two new small modules (`src/log.js`, `src/protocol.js`); limits live in the transport, game state stays in the matchmaker.

**Tech Stack:** Node >= 20.19, ES modules, `ws`, `mongodb`, `node:test`; dev only: ESLint, Prettier.

**Spec:** `README.md` and `../META_Sudoku/docs/online-protocol.md`.

## Global Constraints

- Runtime dependencies stay exactly `mongodb` and `ws`. Dev dependencies: `eslint`, `@eslint/js`, `globals`, `prettier`.
- The deployed client keeps working: same paths, envelope `{ v: 1, game: 'sudoku', ... }`, message types and REST shapes.
- The client sends at most about 10 cursor messages a second plus moves and a ping every 15 s.
- `GET /health` always answers 200 while the process is up (a failing status would make the host restart it and kill live matches).
- Out of scope: reconnect, anti-cheat, authentication, external error tracking or metrics service, other games.

## Review Focus

1. A real player on a slow link whose queued messages arrive in one burst: not disconnected (burst of 60, Task 2).
2. `ALLOWED_ORIGIN` written with a trailing slash: still matches the browser's `Origin` (Task 2).
3. Many players behind one address (same Wi-Fi): up to 20 connect (Task 2).
4. Database hangs: `/health` still answers within 2 s (Task 3).
5. A log field holding an `Error` or a newline: still one valid JSON line (Task 3).

---

### Task 1: Format and lint

**Files:** Create `.prettierrc.json`, `eslint.config.js`, `.gitattributes`; modify `package.json`, `.github/workflows/test.yml`, every `.js` file.

**Interfaces:** Produces scripts `lint` (`eslint .`), `format` (`prettier --write .`), `format:check` (`prettier --check .`).

- [ ] **Step 1:** `npm i -D eslint @eslint/js globals prettier`. Prettier: `{ "singleQuote": true, "printWidth": 120 }`; ignore `docs` and `package-lock.json`. ESLint: `js.configs.recommended` with Node globals, `no-empty` allowing empty catch. `.gitattributes`: `* text=auto eol=lf`.
- [ ] **Step 2:** `npm run format`. Then split by hand what Prettier leaves dense: several declarations on one line, nested ternaries.
- [ ] **Step 3:** In `handler.js`, replace the `if` chain with one named function per route (`health`, `readBoard`, `postScore`, `deleteScores`) and a dispatch on method and path. Same statuses and bodies.
- [ ] **Step 4:** `npm run lint && npm run format:check && npm test` -> all pass. Add the two checks to CI before the tests.
- [ ] **Step 5:** Commit `chore: eslint, prettier, readable routes` (no behaviour change).

### Task 2: WebSocket safety

**Files:** Create `src/protocol.js`, `src/clientAddress.js`, `test/limits.test.js`; modify `src/match/socket.js`, `src/match/matchmaker.js`, `src/server.js`, `src/config.js`, `src/index.js`, `src/leaderboard/rateLimit.js`, `src/leaderboard/validate.js`.

**Interfaces:**
- `protocol.js`: `PROTOCOL_VERSION = 1`, `GAME = 'sudoku'`; used everywhere those literals appear.
- `clientAddress(request, proxyHops) => string`, moved out of `rateLimit.js`.
- `attachSockets(httpServer, { allowedOrigin = '*', proxyHops = 1, maxConnections = 500, maxPerAddress = 20, messagesPerSecond = 30, burst = 60, idleTimeoutMs, pingMs })`.
- `loadConfig()` gains `maxConnections` from `MAX_CONNECTIONS` (500).

Rules:
- Origin: with `allowedOrigin` not `*`, a present and different `Origin` is refused at the handshake (403). Absent `Origin` is allowed. Trailing slash on the setting is ignored.
- Too many connections in total or per address: refused at the handshake (503 / 429). Counts drop on close.
- Message rate: token bucket per connection (`burst` size, refilled at `messagesPerSecond`); empty -> close 1008.
- Envelope: an object with another `v` or `game` gets `error {code:'bad_envelope', message:'unsupported version or game'}` and is not handled. `match.action` whose payload is not a plain object is ignored.

- [ ] **Step 1: Failing tests** (`ws` clients against `createServer`): wrong origin refused, right origin and no origin accepted, setting with trailing slash matches; 3rd connection refused with `maxPerAddress: 2`, accepted after one closes; 100 messages at once with `burst: 60` closes 1008, 40 does not; `v: 2` gets `error` and no `hello.ok`; `match.action` with payload `5` reaches nobody. Existing tests in `matchmaker.test.js` add `v: 1, game: 'sudoku'` to their messages.
- [ ] **Step 2:** `npm test` -> new tests FAIL.
- [ ] **Step 3:** Implement. Use `verifyClient` of `ws` for the handshake checks.
- [ ] **Step 4:** `npm test` -> PASS.
- [ ] **Step 5:** Commit `feat: websocket origin, connection, rate and envelope checks`.

### Task 3: Logs and health

**Files:** Create `src/log.js`, `test/log.test.js`; modify `src/index.js`, `src/server.js`, `src/match/socket.js`, `src/match/matchmaker.js`, `src/leaderboard/{handler,store,connect}.js`, `test/server.test.js`, `test/connect.test.js`.

**Interfaces:**
- `createLogger(write = line => process.stdout.write(line)) => { info(msg, fields), warn(msg, fields), error(msg, fields) }`; line = JSON `{time, level, msg, ...fields}` + `\n`; an `Error` field becomes `{message, stack}`. `export const log = createLogger()`. No `console.*` left in `src/`.
- Events logged: listening, shutdown, database connected / failed, match start / end (`matchId`, `reason`), refused connection (`reason`), rate close, request error. No player names, device ids or message contents.
- `matchmaker.stats() => { players, matches, waiting }`.
- Store: `status() => Promise<'memory' | 'connected' | 'down'>`. Mongo: `db.command({ ping: 1 })`, `down` if it fails or takes over 2 s. Reconnecting store: `down` while not connected (no waiting).
- `GET /health` -> `{ ok: true, database, players, matches, waiting, uptimeSeconds }`.
- Handler maps `StoreUnavailable`, `MongoServerSelectionError` and `MongoNetworkError` to 503.
- `index.js`: `uncaughtException` and `unhandledRejection` -> `log.error('fatal', { error })`, exit 1.

- [ ] **Step 1: Failing tests:** one JSON line per call, with a newline in a field and an `Error` field; health shows `database: 'memory'` and `matches: 1` after a pair; reconnecting store reports `down` during a never-ending connect; a `submit` throwing an error named `MongoNetworkError` answers 503.
- [ ] **Step 2:** `npm test` -> new tests FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `npm run lint && npm run format:check && npm test` -> PASS.
- [ ] **Step 5:** Update README (health fields, limits, `MAX_CONNECTIONS`) and `.env.example`. Commit `feat: json logs and real health`.
