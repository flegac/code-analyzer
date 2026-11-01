import { describe, expect, it } from 'vitest';

import { type LabelBox, overlapping, separateLabels } from './label-separation';

const box = (id: string, x: number, y: number, weight = 1): LabelBox => ({ id, x, y, width: 100, height: 24, weight });
const options = { maxShift: 80 };

describe('separateLabels', () => {
  it('leaves labels that do not overlap where they are', () => {
    const boxes = [box('a', 0, 0), box('b', 300, 0), box('c', 0, 200)];
    const placed = separateLabels(boxes, options);
    for (const b of boxes) expect(placed.get(b.id)).toEqual({ x: b.x, y: b.y });
  });

  it('parts two labels that sit on top of one another', () => {
    const boxes = [box('a', 0, 0), box('b', 0, 0)];
    const placed = separateLabels(boxes, options);
    expect(overlapping(boxes, placed)).toBe(0);
  });

  it('moves the light label more than the heavy one', () => {
    const boxes = [box('big', 0, 0, 100), box('small', 0, 4, 1)];
    const placed = separateLabels(boxes, options);
    const bigShift = Math.hypot(placed.get('big')!.x, placed.get('big')!.y);
    const smallShift = Math.hypot(placed.get('small')!.x, placed.get('small')!.y - 4);
    expect(bigShift).toBeLessThan(smallShift);
  });

  it('untangles a crowd, keeping every label close to its place', () => {
    const boxes = Array.from({ length: 12 }, (_, i) => box(`l${i}`, 200 + (i % 4) * 20, 200 + Math.floor(i / 4) * 6, 12 - i));
    const placed = separateLabels(boxes, { maxShift: 200, iterations: 200 });
    expect(overlapping(boxes, placed)).toBe(0);
    for (const b of boxes) expect(Math.hypot(placed.get(b.id)!.x - b.x, placed.get(b.id)!.y - b.y)).toBeLessThanOrEqual(200 + 1e-6);
  });

  it('never moves a label farther than allowed', () => {
    const boxes = Array.from({ length: 10 }, (_, i) => box(`l${i}`, 0, 0, 10 - i));
    const placed = separateLabels(boxes, { maxShift: 30 });
    for (const b of boxes) expect(Math.hypot(placed.get(b.id)!.x, placed.get(b.id)!.y)).toBeLessThanOrEqual(30 + 1e-6);
  });

  it('gives the same placement for the same input', () => {
    const boxes = [box('a', 0, 0), box('b', 10, 5), box('c', 5, 10)];
    expect(separateLabels(boxes, options)).toEqual(separateLabels(boxes, options));
  });

  it('copes with no label', () => {
    expect(separateLabels([], options).size).toBe(0);
  });
});
