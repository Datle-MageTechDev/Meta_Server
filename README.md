# Meta_Server

Temporary server for Sudoku Lens, two jobs in one process:

- **Battle matchmaking relay**: WebSocket `/ws`. `GET /` answers `ok` (use it to wake the host).
- **Leaderboard**: REST under `/api/v1` (`GET /health`, `GET /api/v1/leaderboard/sudoku/{board}?limit=&deviceId=`, `POST /api/v1/scores`, `DELETE /api/v1/scores?deviceId=`). Spec: the game repo's `docs/online-protocol.md`. Code in `leaderboard/` is a copy of `META_Sudoku_Server/src`.

Run: `npm install`, then `npm start` (port from `PORT`, default 8787). Without `MONGODB_URI` scores live in memory (lost on restart or when Render sleeps). With it they are kept in MongoDB (database `sudoku`, collection `scores`, indexes made on first start); if the database cannot be reached the server logs it and falls back to memory, so Battle still works.

Env: `PORT`, `MONGODB_URI`, `ALLOWED_ORIGIN` (the game's origin for CORS; default `*`). See `.env.example`.

## Deploy on Render
New > Web Service > this repo. Build command `npm install`, start command `npm start`, instance type Free.
Then in the game (`src/Script/Config/GameConfig.ts`): `onlineTuning.devSocketUrl` = `wss://<app>.onrender.com/ws`, and `onlineTuning.apiUrl` = `https://<app>.onrender.com` (no `/api/v1`, no trailing slash).
The free plan sleeps when idle; the first call after a quiet spell takes 30 to 60 seconds.

## MongoDB Atlas (free M0, no card)
1. mongodb.com/atlas: create a project and a free **M0** cluster.
2. Database Access: add a user with a password (read and write to any database).
3. Network Access: add `0.0.0.0/0` (Render has no fixed address).
4. Connect > Drivers: copy `mongodb+srv://USER:PASSWORD@CLUSTER.mongodb.net/`. Keep it secret.
5. Render > the service > Environment: add `MONGODB_URI` with that string. Redeploy. The log says `leaderboard: MongoDB`.
