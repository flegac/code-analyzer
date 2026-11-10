import { describe, expect, it } from 'vitest';
import { languageBoxes } from './language-boxes';

const block = (x: number, y: number) => ({ center: { x, y, z: 0 }, width: 10, height: 10 });

describe('languageBoxes', () => {
  const blocks = new Map([['a', block(0, 0)], ['b', block(20, 0)], ['c', block(100, 0)], ['d', block(200, 0)]]);
  const languages = new Map([['a', 'Rust'], ['b', 'Rust'], ['c', 'Python'], ['d', '']]);
  const boxes = languageBoxes(blocks, languages, 2, 1);

  it('gives one box per language, none to the blocks without', () => {
    expect(boxes.map((box) => box.language).sort()).toEqual(['Python', 'Rust']);
  });

  it('holds the blocks of its language, a margin around them, under its name', () => {
    const rust = boxes.find((box) => box.language === 'Rust')!;
    expect(rust.center.x - rust.width / 2).toBeLessThanOrEqual(-5 - 2);
    expect(rust.center.x + rust.width / 2).toBeGreaterThanOrEqual(25 + 2);
    expect(rust.center.y - rust.height / 2).toBeCloseTo(-7);
    expect(rust.center.y + rust.height / 2).toBeCloseTo(7 + rust.caption.band);
  });
});
