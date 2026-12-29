export class StoreUnavailable extends Error {}

/**
 * A store that connects in the background and retries. Calls wait for a running attempt; after a failed one they
 * reject with StoreUnavailable, so nothing is ever "saved" somewhere that will be lost.
 */
export const createReconnectingStore = ({ connect, retryMs = 30000, log = console.log }) => {
  let ready,
    timer,
    closed = false;
  const attempt = () => {
    ready = connect().then(
      (store) => {
        log('leaderboard: database connected');
        return store;
      },
      (error) => {
        log('leaderboard: database failed, retrying:', error.message);
        if (!closed) timer = setTimeout(attempt, retryMs).unref();
        throw new StoreUnavailable(error.message);
      },
    );
    ready.catch(() => {}); // callers get the rejection; with no caller it must not crash the process
  };
  attempt();
  return {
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
