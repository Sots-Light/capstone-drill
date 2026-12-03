import { DomainError } from "../domain/errors.js";

export function createRateLimiter({ limit, windowMilliseconds, now = () => Date.now() }) {
  if (!Number.isSafeInteger(limit) || limit < 1) {
    throw new TypeError("Rate limit must be a positive whole number");
  }
  if (!Number.isSafeInteger(windowMilliseconds) || windowMilliseconds < 1) {
    throw new TypeError("Rate-limit window must be a positive whole number of milliseconds");
  }

  const clients = new Map();

  return {
    consume(clientIp) {
      if (typeof clientIp !== "string" || clientIp.length === 0) {
        throw new TypeError("A client IP address is required for rate limiting");
      }

      const currentTime = now();
      for (const [ip, bucket] of clients) {
        if (currentTime - bucket.startedAt >= windowMilliseconds) clients.delete(ip);
      }

      const bucket = clients.get(clientIp);
      if (!bucket || currentTime - bucket.startedAt >= windowMilliseconds) {
        clients.set(clientIp, { startedAt: currentTime, count: 1 });
        return;
      }
      if (bucket.count >= limit) {
        throw new DomainError("RATE_LIMITED", "Too many attempts. Please try again later.");
      }
      bucket.count += 1;
    },
  };
}
