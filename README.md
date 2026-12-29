# Meta_Server

Game server for Sudoku Lens, two jobs in one Node process:

- **Battle matchmaking relay**: WebSocket `/ws`. It pairs players, numbers messages and relays them; game rules live in the client. `GET /` answers `ok` (use it to wake the host).
- **Leaderboard**: REST under `/api/v1` (`GET /api/v1/leaderboard/sudoku/{board}?limit=&deviceId=`, `POST /api/v1/scores`, `DELETE /api/v1/scores?deviceId=`), plus `GET /health`.

Protocol spec: the game repo's `docs/online-protocol.md`.

## Layout

```
src/index.js             boot: config, store, listen, shutdown
src/config.js            env -> config
src/server.js            HTTP routes + WebSocket
src/match/matchmaker.js  queues and matches, no I/O
src/match/socket.js      WebSocket transport, idle timeout
src/leaderboard/         routes, rate limit, stores, input checks
test/                    node --test
```

## Run

Node 20.19 or newer. `npm install`, then `npm start`; `npm test` runs the tests.

| Env                  | Default | Meaning                                                                    |
| -------------------- | ------- | -------------------------------------------------------------------------- |
| `PORT`               | 8787    | listen port                                                                |
| `MONGODB_URI`        | empty   | empty: scores live in memory (lost on restart)                             |
| `ALLOWED_ORIGIN`     | `*`     | the game's origin, for CORS                                                |
| `TRUSTED_PROXY_HOPS` | 1       | which `x-forwarded-for` entry, from the right, is the player; 0 = no proxy |

`MAX_CONNECTIONS` (default 500) caps WebSocket connections. `MAX_PER_ADDRESS` (off by default) caps them per address: set it (20 is enough) only after `TRUSTED_PROXY_HOPS` is confirmed, or players behind one proxy lock each other out. A connection sending more than 30 messages a second (burst 600) is closed.

With `ALLOWED_ORIGIN` set, other web pages are refused, on `/ws` and REST. Keep `*` while the game is served from more than one address (only one origin can be set).

`GET /health` always answers 200 while the process is up, with `database` (`memory`, `connected`, `down`), `players`, `matches`, `waiting` and `uptimeSeconds`. Logs are one JSON object per line.

A local `.env` is read if present (see `.env.example`).

With `MONGODB_URI` scores are kept in MongoDB (database `sudoku`, collection `scores`). While the database cannot be reached the server retries every 30 s and the leaderboard answers `503`; Battle keeps working.

## Deploy on Render

New > Web Service > this repo. Build command `npm install`, start command `npm start`, instance type Free.
Then in the game (`src/Script/Config/GameConfig.ts`): `onlineTuning.devSocketUrl` = `wss://<app>.onrender.com/ws`, and `onlineTuning.apiUrl` = `https://<app>.onrender.com` (no `/api/v1`, no trailing slash).
The free plan sleeps when idle; the first call after a quiet spell takes 30 to 60 seconds.

After the first deploy, log the `x-forwarded-for` header once from a device whose public IP you know, and set `TRUSTED_PROXY_HOPS` to that IP's position counted from the right. A wrong value makes players share one write limit (and one connection limit, when `MAX_PER_ADDRESS` is set).

## MongoDB Atlas (free M0, no card)

1. mongodb.com/atlas: create a project and a free **M0** cluster.
2. Database Access: add a user with a password (read and write to any database).
3. Network Access: add `0.0.0.0/0` (Render has no fixed address).
4. Connect > Drivers: copy `mongodb+srv://USER:PASSWORD@CLUSTER.mongodb.net/`. Keep it secret.
5. Render > the service > Environment: add `MONGODB_URI` with that string. Redeploy. The log says `database connected`.
