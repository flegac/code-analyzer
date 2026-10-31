import { describe, expect, it } from 'vitest';

import { Heap } from './heap';

describe('Heap', () => {
  it('gives the items in order', () => {
    const heap = new Heap<number>((a, b) => a < b);
    [5, 1, 4, 2, 3, 9, 0].forEach((value) => heap.push(value));
    const out: number[] = [];
    while (heap.size > 0) out.push(heap.pop()!);
    expect(out).toEqual([0, 1, 2, 3, 4, 5, 9]);
  });

  it('takes items in between pops', () => {
    const heap = new Heap<number>((a, b) => a > b);
    heap.push(1);
    heap.push(7);
    expect(heap.pop()).toBe(7);
    heap.push(3);
    expect([heap.pop(), heap.pop(), heap.pop()]).toEqual([3, 1, undefined]);
  });

  it('sorts a lot of values', () => {
    const heap = new Heap<number>((a, b) => a < b);
    const values = Array.from({ length: 2000 }, (_, i) => (i * 7919) % 2003);
    values.forEach((value) => heap.push(value));
    const out = Array.from({ length: values.length }, () => heap.pop()!);
    expect(out).toEqual([...values].sort((a, b) => a - b));
  });
});
