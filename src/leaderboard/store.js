// A store keeps one best row per (board, deviceId). Order: score high to low, then time short to long, then first posted.
// Store = { submit(entry), board(boardId, deviceId, limit), remove(deviceId), close() }

const before = (a, b) => (a.score !== b.score ? a.score > b.score : a.time !== b.time ? a.time < b.time : a.at < b.at);
const beats = (entry, old) => entry.score > old.score || (entry.score === old.score && entry.time < old.time);
const publicRow = (row, rank) => ({ rank, name: row.name, score: row.score, time: row.time });

/** The same store on MongoDB: one document per (board, deviceId) in the `scores` collection (see the design's Database section). */
export const createMongoStore = async (uri, dbName = 'sudoku') => {
  const { MongoClient } = await import('mongodb'); // loaded here so the memory store (and the tests) need no driver
  const client = new MongoClient(uri);
  let scores;
  try {
    await client.connect();
    scores = client.db(dbName).collection('scores');
    await scores.createIndex({ board: 1, deviceId: 1 }, { unique: true });
    await scores.createIndex({ board: 1, score: -1, time: 1, at: 1 });
  } catch (error) {
    await client.close(); // the caller retries with a new client
    throw error;
  }
  const sortOrder = { score: -1, time: 1, at: 1 };
  // shortcut: `at` has millisecond resolution, so two posts in one millisecond with equal score and time can share a rank.
  const rankOf = async (row) =>
    1 +
    (await scores.countDocuments({
      board: row.board,
      $or: [
        { score: { $gt: row.score } },
        { score: row.score, time: { $lt: row.time } },
        { score: row.score, time: row.time, at: { $lt: row.at } },
      ],
    }));
  return {
    async status() {
      const late = new Promise((resolve) => setTimeout(resolve, 2000, 'down').unref());
      const ping = client
        .db(dbName)
        .command({ ping: 1 })
        .then(
          () => 'connected',
          () => 'down',
        );
      return Promise.race([ping, late]);
    },
    async submit({ board, deviceId, name, score, time }) {
      const key = { board, deviceId };
      const fresh = { name, score, time, at: new Date() };
      try {
        const made = await scores.updateOne(key, { $setOnInsert: fresh }, { upsert: true });
        if (made.upsertedCount) return;
      } catch (error) {
        if (error?.code !== 11000) throw error; // two first posts raced: the other won, treat ours as an update
      }
      // One conditional write, so two racing posts never downgrade the stored best.
      const better = await scores.updateOne(
        { ...key, $or: [{ score: { $lt: score } }, { score, time: { $gt: time } }] },
        { $set: fresh },
      );
      if (!better.matchedCount) await scores.updateOne(key, { $set: { name } });
    },
    async board(boardId, deviceId, limit) {
      const top = await scores.find({ board: boardId }).sort(sortOrder).limit(limit).toArray();
      const mine = deviceId ? await scores.findOne({ board: boardId, deviceId }) : null;
      const row = (doc, rank) => ({ rank, name: doc.name, score: doc.score, time: doc.time });
      return { top: top.map((doc, i) => row(doc, i + 1)), you: mine ? row(mine, await rankOf(mine)) : null };
    },
    async remove(deviceId) {
      return (await scores.deleteMany({ deviceId })).deletedCount;
    },
    async close() {
      await client.close();
    },
  };
};

// shortcut: a cap on the rows kept (the worst go first), so a flood of made-up device ids cannot fill the memory. The Mongo store has no cap.
const maxMemoryRows = 3000;

export const createMemoryStore = () => {
  const rows = new Map(); // `${board}|${deviceId}` -> { board, deviceId, name, score, time, at }
  let clock = 0; // a counter, not Date.now(): two posts in one millisecond still have an order
  return {
    async status() {
      return 'memory';
    },
    async submit({ board, deviceId, name, score, time }) {
      const key = `${board}|${deviceId}`;
      const old = rows.get(key);
      if (!old) {
        rows.set(key, { board, deviceId, name, score, time, at: ++clock });
        if (rows.size > maxMemoryRows) {
          let worst = null;
          for (const row of rows.values()) if (!worst || before(worst, row)) worst = row;
          rows.delete(`${worst.board}|${worst.deviceId}`);
        }
      } else if (beats({ score, time }, old)) rows.set(key, { ...old, name, score, time, at: ++clock });
      else old.name = name;
    },
    async board(boardId, deviceId, limit) {
      const sorted = [...rows.values()].filter((row) => row.board === boardId).sort((a, b) => (before(a, b) ? -1 : 1));
      const index = deviceId ? sorted.findIndex((row) => row.deviceId === deviceId) : -1;
      return {
        top: sorted.slice(0, limit).map((row, i) => publicRow(row, i + 1)),
        you: index < 0 ? null : publicRow(sorted[index], index + 1),
      };
    },
    async remove(deviceId) {
      let removed = 0;
      for (const [key, row] of rows)
        if (row.deviceId === deviceId) {
          rows.delete(key);
          removed++;
        }
      return removed;
    },
    async close() {},
  };
};
