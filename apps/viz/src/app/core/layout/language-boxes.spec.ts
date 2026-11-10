import { describe, expect, it } from 'vitest';
import { languageBoxes, languageFrame } from './language-boxes';

describe('languageFrame', () => {
  it('adds a band for the name over the content', () => {
    const frame = languageFrame('Rust', { width: 400, height: 300 }, 1);
    expect(frame.height).toBeCloseTo(300 + frame.caption.band);
    expect(frame.width).toBeGreaterThanOrEqual(400);
  });
});

describe('languageBoxes', () => {
  it('names each box and keeps its place and size', () => {
    const frame = languageFrame('Rust', { width: 400, height: 300 }, 1);
    const boxes = languageBoxes(new Map([['Rust', { center: { x: 1, y: 2, z: 0 }, width: frame.width, height: frame.height }]]), new Map([['Rust', frame]]));
    expect(boxes).toEqual([{ language: 'Rust', center: { x: 1, y: 2, z: 0 }, width: frame.width, height: frame.height, caption: frame.caption }]);
  });
});
