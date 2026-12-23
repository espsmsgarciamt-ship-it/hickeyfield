// With the scanner left open, decides whether a code is a new item or the same one still in view.

/** A code counts again only after it has been out of sight for `wait` milliseconds. */
export function createRepeatGuard(wait = 2000) {
  const seen = new Map();
  let lastCounted = null;
  return (code, now = Date.now(), source = "bars") => {
    const before = seen.get(code);
    seen.set(code, now);
    if (source === "digits" && code === lastCounted) return false;
    if (before !== undefined && now - before < wait) return false;
    lastCounted = code;
    return true;
  };
}
