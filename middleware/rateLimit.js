const windows = new Map();

module.exports = function rateLimit({ limit, windowMs, message = "Too many requests. Please try again later." }) {
  return (req, res, next) => {
    const now = Date.now();
    const key = `${req.baseUrl}${req.route?.path || req.path}:${req.user?.id || req.ip || req.socket.remoteAddress || "unknown"}`;
    let entry = windows.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs };
      windows.set(key, entry);
    }
    entry.count += 1;
    res.setHeader("RateLimit-Limit", String(limit));
    res.setHeader("RateLimit-Remaining", String(Math.max(0, limit - entry.count)));
    res.setHeader("RateLimit-Reset", String(Math.ceil(entry.resetAt / 1000)));
    if (entry.count > limit) return res.status(429).json({ success: false, code: "RATE_LIMITED", message });
    if (windows.size > 10000) {
      for (const [storedKey, value] of windows) if (value.resetAt <= now) windows.delete(storedKey);
    }
    return next();
  };
};
