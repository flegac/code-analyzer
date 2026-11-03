import { describe, expect, it } from 'vitest';

import { problemColor } from './problem-color';

describe('problemColor', () => {
  it('goes from green through yellow to red', () => {
    expect(problemColor(0)).toBe('#2fbf71');
    expect(problemColor(1)).toBe('#e63946');
    expect(problemColor(0.34)).not.toBe(problemColor(0.9));
  });

  it('takes a weight that is not a number for a correct one', () => {
    expect(problemColor(Number.NaN)).toBe(problemColor(0));
  });
});
