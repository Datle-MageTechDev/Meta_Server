// Boot: config, store, listen. Matchmaking is on /ws, the leaderboard on /api/v1.
import { loadConfig } from './config.js';
import { createServer } from './server.js';
import { createMemoryStore, createMongoStore } from './leaderboard/store.js';
import { createReconnectingStore } from './leaderboard/connect.js';

try {
  process.loadEnvFile();
} catch {} // .env is for local runs; hosts set the variables themselves
const { port, mongoUri, allowedOrigin, proxyHops, maxConnections } = loadConfig();

// With a database configured there is no memory fallback: while it is down the leaderboard answers 503.
const store = mongoUri ? createReconnectingStore({ connect: () => createMongoStore(mongoUri) }) : createMemoryStore();
if (!mongoUri) console.log('leaderboard: memory');

const server = createServer({ store, allowedOrigin, proxyHops, maxConnections });
server.listen(port, () => console.log(`listening on ${port}`));

// A deploy sends SIGTERM: tell the players, close everything, and do not hang on a stuck socket or database.
const shutdown = () => {
  setTimeout(() => process.exit(0), 5000).unref();
  for (const socket of server.sockets.clients) socket.close(1001);
  server.close();
  server.closeAllConnections();
  store.close().catch((error) => console.log('store close failed:', error.message));
};
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
