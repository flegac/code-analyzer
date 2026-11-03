import { describe, expect, it } from 'vitest';

import { type LabelSpot, placeLabels } from './label-callouts';

const view = { width: 1000, height: 600 };
const spot = (id: string, x: number, y: number, radiusPx: number, weight = 10): LabelSpot => ({ id, x, y, radiusPx, width: 120, height: 24, weight });

describe('placeLabels', () => {
  it('keeps the name of a cluster that is big enough over its middle', () => {
    const places = placeLabels([spot('a', 500, 300, 200)], view);
    expect(places.get('a')).toEqual({ kind: 'inside', x: 500, y: 300 });
  });

  it('sets the name of a small cluster out at the edge of the drawing, on its side', () => {
    const spots = [spot('left', 300, 300, 10), spot('right', 700, 300, 10)];
    const places = placeLabels(spots, view);
    const left = places.get('left');
    const right = places.get('right');
    expect(left?.kind).toBe('callout');
    expect(right?.kind).toBe('callout');
    if (left?.kind === 'callout' && right?.kind === 'callout') {
      expect(left.x).toBeLessThan(300);
      expect(right.x).toBeGreaterThan(700);
    }
  });

  it('parts the names set out so that they do not overlap', () => {
    const spots = Array.from({ length: 8 }, (_, index) => spot(`c${index}`, 480 + index * 6, 300 + index * 3, 8, 10 + index));
    const boxes = [...placeLabels(spots, view)].flatMap(([, place]) => (place.kind === 'callout' ? [place] : []));
    expect(boxes.length).toBeGreaterThanOrEqual(6);
    for (const [index, a] of boxes.entries()) {
      for (const b of boxes.slice(index + 1)) expect(Math.abs(a.x - b.x) >= 120 || Math.abs(a.y - b.y) >= 24).toBe(true);
    }
  });

  it('keeps every name on the screen', () => {
    const spots = [spot('a', 5, 5, 4), spot('b', 995, 595, 4), spot('c', 500, 300, 4)];
    for (const place of placeLabels(spots, view).values()) {
      if (place.kind === 'hidden') continue;
      expect(place.x).toBeGreaterThanOrEqual(60);
      expect(place.x).toBeLessThanOrEqual(940);
      expect(place.y).toBeGreaterThanOrEqual(12);
      expect(place.y).toBeLessThanOrEqual(588);
    }
  });

  it('keeps fewer names round a drawing that is small on the screen', () => {
    const crowd = (spread: number) => Array.from({ length: 30 }, (_, index) => spot(`c${index}`, 500 + Math.cos(index) * spread, 300 + Math.sin(index) * spread * 0.6, 4, index));
    const named = (spots: LabelSpot[]) => [...placeLabels(spots, view).values()].filter((place) => place.kind === 'callout').length;
    expect(named(crowd(30))).toBeLessThan(named(crowd(400)));
  });

  it('drops the names of the smallest clusters when there are too many', () => {
    const spots = Array.from({ length: 10 }, (_, index) => spot(`c${index}`, 100 + index * 80, 300, 6, index));
    const places = placeLabels(spots, { ...view, maxCallouts: 4 });
    const kinds = [...places.values()].map((place) => place.kind);
    expect(kinds.filter((kind) => kind === 'callout')).toHaveLength(4);
    expect(places.get('c9')?.kind).toBe('callout');
    expect(places.get('c0')?.kind).toBe('hidden');
  });
});
