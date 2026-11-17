import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { Throttle } from './throttle';

describe('Throttle', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('gives the first value at once, then the last of each pause, never losing the last one', () => {
    const seen: number[] = [];
    const throttle = new Throttle<number>((value) => seen.push(value), 100, () => Date.now());
    throttle.push(1);
    throttle.push(2);
    throttle.push(3);
    expect(seen).toEqual([1]);
    vi.advanceTimersByTime(100);
    expect(seen).toEqual([1, 3]);
    throttle.push(4);
    throttle.flush();
    expect(seen).toEqual([1, 3, 4]);
  });
});
