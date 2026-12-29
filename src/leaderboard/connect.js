import { log as logger } from '../log.js';

export class StoreUnavailable extends Error {}

/**
 * A store that connects in the background and retries. Calls wait for a running attempt; after a failed one they
 * reject with StoreUnavailable, so nothing is ever "saved" somewhere that will be lost.
 */
export const createReconnectingStore = ({ connect, retryMs = 30000, log = logger.info, warn = logger.warn }) => {
  let ready,
    timer,
    closed = false,
    connected;
  const attempt = () => {
    ready = connect().then(
      (store) => {
        log('database connected');
        connected = store;
        return store;
      },
      (error) => {
        warn('database failed, retrying', { error: error.message });
        if (!closed) timer = setTimeout(attempt, retryMs).unref();
        throw new StoreUnavailable(error.message);
      },
    );
    ready.catch(() => {}); // callers get the rejection; with no caller it must not crash the process
  };
  attempt();
  return {
    status: async () => (connected ? connected.status() : 'down'), // never waits
    submit: async (entry) => (await ready).submit(entry),
    board: async (...args) => (await ready).board(...args),
    remove: async (id) => (await ready).remove(id),
    async close() {
      closed = true;
      clearTimeout(timer);
      await ready.then(
        (store) => store.close(),
        () => {},
      );
    },
  };
};
