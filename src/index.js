// Boot: config, store, listen. Matchmaking is on /ws, the leaderboard on /api/v1.
import { loadConfig } from './config.js';
import { createServer } from './server.js';
import { createMemoryStore, createMongoStore } from './leaderboard/store.js';

try { process.loadEnvFile(); } catch {} // .env is for local runs; hosts set the variables themselves
const { port, mongoUri, allowedOrigin, proxyHops } = loadConfig();

// Memory until MongoDB is connected: the port opens at once.
let current = createMemoryStore();
const store = { submit: entry => current.submit(entry), board: (...args) => current.board(...args), remove: id => current.remove(id) };
if (mongoUri) {
  createMongoStore(mongoUri).then(
    mongo => { current = mongo; console.log('leaderboard: MongoDB'); },
    error => console.log('leaderboard: MongoDB failed, staying on memory:', error.message));
} else console.log('leaderboard: memory');

createServer({ store, allowedOrigin, proxyHops }).listen(port, () => console.log(`listening on ${port}`));
