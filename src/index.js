// Boot: config, store, listen. Matchmaking is on /ws, the leaderboard on /api/v1.
import { loadConfig } from './config.js';
import { createServer } from './server.js';
import { createMemoryStore, createMongoStore } from './leaderboard/store.js';
import { createReconnectingStore } from './leaderboard/connect.js';

try { process.loadEnvFile(); } catch {} // .env is for local runs; hosts set the variables themselves
const { port, mongoUri, allowedOrigin, proxyHops } = loadConfig();

// With a database configured there is no memory fallback: while it is down the leaderboard answers 503.
const store = mongoUri ? createReconnectingStore({ connect: () => createMongoStore(mongoUri) }) : createMemoryStore();
if (!mongoUri) console.log('leaderboard: memory');

createServer({ store, allowedOrigin, proxyHops }).listen(port, () => console.log(`listening on ${port}`));
