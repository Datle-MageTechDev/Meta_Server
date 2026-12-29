// One JSON object per line, so a host's log search can filter on fields. Never pass names, device ids or message contents.
const plain = (key, value) => (value instanceof Error ? { message: value.message, stack: value.stack } : value);

export const createLogger = (write = (line) => process.stdout.write(line)) => {
  const at = (level) => (msg, fields) =>
    write(`${JSON.stringify({ time: new Date().toISOString(), level, msg, ...fields }, plain)}\n`);
  return { info: at('info'), warn: at('warn'), error: at('error') };
};

export const log = createLogger();
