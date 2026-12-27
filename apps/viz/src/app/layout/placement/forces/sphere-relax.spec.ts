import { describe, expect, it } from 'vitest';

import { fibonacciSphere } from '../../clusters/spheres/system-layout';
import { type RelaxLink, relaxOnSphere } from './sphere-relax';

const start = (count: number) => {
  const points = fibonacciSphere(count);
  return Float64Array.from(points.flatMap((point) => [point.x, point.y, point.z]));
};
const gap = (directions: Float64Array, a: number, b: number) =>
  Math.hypot(directions[a * 3] - directions[b * 3], directions[a * 3 + 1] - directions[b * 3 + 1], directions[a * 3 + 2] - directions[b * 3 + 2]);

/** Two cliques whose members alternate, so that the order of the points tells nothing about who is linked. */
const cliques = (size: number) => {
  const links: RelaxLink[] = [];
  for (let i = 0; i < size * 2; i++) for (let j = i + 1; j < size * 2; j++) if (i % 2 === j % 2) links.push({ a: i, b: j, weight: 1 });
  return links;
};

describe('relaxOnSphere', () => {
  it('brings linked points together and keeps the others apart', () => {
    const size = 12;
    const directions = start(size * 2);
    const links = cliques(size);
    const groups = new Array<number>(size * 2).fill(0);
    const mean = (pairs: [number, number][]) => pairs.reduce((sum, [a, b]) => sum + gap(directions, a, b), 0) / pairs.length;
    const within: [number, number][] = [];
    const across: [number, number][] = [];
    for (let i = 0; i < size * 2; i++) for (let j = i + 1; j < size * 2; j++) (i % 2 === j % 2 ? within : across).push([i, j]);

    const before = mean(within) / mean(across);
    relaxOnSphere(directions, groups, links);

    expect(mean(within) / mean(across)).toBeLessThan(before * 0.8);
  });

  it('keeps every point on the sphere and none on top of another', () => {
    const directions = start(30);
    relaxOnSphere(directions, new Array<number>(30).fill(0), cliques(15));

    for (let i = 0; i < 30; i++) {
      expect(Math.hypot(directions[i * 3], directions[i * 3 + 1], directions[i * 3 + 2])).toBeCloseTo(1);
      for (let j = i + 1; j < 30; j++) expect(gap(directions, i, j)).toBeGreaterThan(1e-3);
    }
  });

  it('gives the same result every time', () => {
    const first = start(20);
    const second = start(20);

    relaxOnSphere(first, new Array<number>(20).fill(0), cliques(10));
    relaxOnSphere(second, new Array<number>(20).fill(0), cliques(10));

    expect(Array.from(first)).toEqual(Array.from(second));
  });

  it('leaves points alone when nothing links them', () => {
    const directions = start(10);
    const before = Array.from(directions);

    relaxOnSphere(directions, new Array<number>(10).fill(0), []);

    expect(Array.from(directions)).toEqual(before);
  });
});
