export function createClock(now = () => new Date()) {
  if (typeof now !== "function") {
    throw new TypeError("Clock source must be a function");
  }

  return {
    now() {
      const current = now();
      const date = current instanceof Date ? new Date(current.getTime()) : new Date(current);
      if (Number.isNaN(date.getTime())) {
        throw new TypeError("Clock source must return a valid date");
      }
      return date;
    },
  };
}
