export function throttle<A extends unknown[]>(fn: (...args: A) => void, waitMs: number) {
  let lastCall = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: A | undefined;

  return (...args: A) => {
    const remaining = waitMs - (Date.now() - lastCall);
    if (remaining <= 0) {
      lastCall = Date.now();
      fn(...args);
      return;
    }
    pending = args;
    timer ??= setTimeout(() => {
      timer = undefined;
      lastCall = Date.now();
      if (pending) fn(...pending);
    }, remaining);
  };
}
