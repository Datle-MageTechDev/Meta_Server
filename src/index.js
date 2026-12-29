// Boot: config, store, listen. Matchmaking is on /ws, the leaderboard on /api/v1.
import { loadConfig } from './config.js';
import { createServer } from './server.js';
import { createMemoryStore, createMongoStore } from './leaderboard/store.js';
import { createReconnectingStore } from './leaderboard/connect.js';
import { log } from './log.js';

// A bug nobody caught: say what it was, then exit so the host restarts a clean process.
const fatal = (error) => {
  log.error('fatal', { error });
  process.exit(1);
};
process.on('uncaughtException', fatal);
process.on('unhandledRejection', fatal);

try {
  process.loadEnvFile();
} catch {} // .env is for local runs; hosts set the variables themselves
const { port, mongoUri, allowedOrigin, proxyHops, maxConnections, maxPerAddress } = loadConfig();

// With a database configured there is no memory fallback: while it is down the leaderboard answers 503.
const store = mongoUri ? createReconnectingStore({ connect: () => createMongoStore(mongoUri) }) : createMemoryStore();
if (!mongoUri) log.info('leaderboard in memory');

const server = createServer({ store, allowedOrigin, proxyHops, maxConnections, maxPerAddress });
server.listen(port, () => log.info('listening', { port }));

// A deploy sends SIGTERM: tell the players, close everything, and do not hang on a stuck socket or database.
const shutdown = () => {
  log.info('shutting down');
  setTimeout(() => process.exit(0), 5000).unref();
  for (const socket of server.sockets.clients) socket.close(1001);
  server.close();
  server.closeAllConnections();
  store.close().catch((error) => log.error('store close failed', { error }));
};
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
