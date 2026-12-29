import { clientAddress } from '../clientAddress.js';

/**
 * At most `limit` calls per client address in `windowMs`. Returns (request) => true when the call must be refused.
 * shortcut: per process and kept in memory, fine for one instance.
 */
export const createRateLimiter = ({ limit = 30, windowMs = 60000, proxyHops = 1 } = {}) => {
  const slots = new Map(); // address -> { count, resetAt }
  return (request) => {
    const address = clientAddress(request, proxyHops);
    const now = Date.now();
    if (slots.size > 10000) for (const [key, slot] of slots) if (slot.resetAt <= now) slots.delete(key);
    const slot = slots.get(address);
    if (!slot || slot.resetAt <= now) {
      slots.set(address, { count: 1, resetAt: now + windowMs });
      return false;
    }
    return ++slot.count > limit;
  };
};
