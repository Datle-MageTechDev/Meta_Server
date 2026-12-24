# Meta_Server

Temporary Battle matchmaking relay for Sudoku Lens (WebSocket `/ws`, no REST). `GET /` answers `ok` (use it to wake the host).

Run: `npm start` (port from `PORT`, default 8787).

Deploy on Render: New > Web Service > this repo, build command empty, start command `npm start`.
Then set `onlineTuning.devSocketUrl` in the game to `wss://<app>.onrender.com/ws`.
