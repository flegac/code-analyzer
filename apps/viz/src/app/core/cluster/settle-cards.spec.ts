import { describe, expect, it } from 'vitest';

import { reachOf, settleCards } from './settle-cards';

const card = (x: number, y: number) => ({ x, y, width: 40, height: 20 });
const cards = [card(-500, 0), card(500, 0), card(0, 400), card(10, -400)];
const between = (at: { x: number; y: number }[], a: number, b: number) => Math.hypot(at[a].x - at[b].x, at[a].y - at[b].y);

describe('settleCards', () => {
  it('brings cards far apart close, each staying on its side and clear of the others', () => {
    const at = settleCards(cards, [], 1);

    expect(reachOf(cards, at)).toBeLessThan(100);
    expect(at[0].x).toBeLessThan(at[1].x);
    expect(at[2].y).toBeGreaterThan(at[3].y);
    expect(at.every((one, i) => at.slice(i + 1).every((other) => Math.abs(one.x - other.x) >= 39.99 || Math.abs(one.y - other.y) >= 19.99))).toBe(true);
  });

  it('is looser with more repulsion, and draws closer the cards using one another', () => {
    const many = Array.from({ length: 12 }, (_, i) => card(300 * Math.cos(i), 300 * Math.sin(i * 1.7)));
    const loose = settleCards(many, [], 4);

    expect(reachOf(many, loose)).toBeGreaterThan(reachOf(many, settleCards(many, [], 1)) * 1.15);
    expect(between(settleCards(many, [[0, 1]], 4), 0, 1)).toBeLessThan(between(loose, 0, 1) * 0.75);
  });
});
