import { describe, expect, it } from 'vitest';

import { displacementOf, ownerOf } from './data-class';

describe('ownerOf', () => {
  it('is the class of a member, the file of a free function', () => {
    expect(ownerOf('a.m::Mesh/vertices')).toBe('a.m::Mesh');
    expect(ownerOf('a.m::draw')).toBe('a.m');
  });
});

describe('displacementOf', () => {
  it('is 0 for the members of one class: the card is that of a real one', () => {
    expect(displacementOf(['a::Mesh/x', 'a::Mesh/y'])).toEqual({ weight: 0, away: [] });
  });

  it('grows with the members that come from elsewhere, and names them', () => {
    const { weight, away } = displacementOf(['a::Mesh/x', 'a::Mesh/y', 'b::Cache/z', 'c::Pool/w']);
    expect(weight).toBeCloseTo(0.5);
    expect(away).toEqual(['b::Cache/z', 'c::Pool/w']);
  });

  it('has nothing to say about no member', () => {
    expect(displacementOf([])).toEqual({ weight: 0, away: [] });
  });
});
