import { describe, expect, it } from 'vitest';

import { ClusterNamer } from './cluster-namer';

const groups = (...entries: [string, string[]][]) => new Map(entries);
const some = () => groups(['c1', ['a.render::draw', 'a.render::paint', 'a.render::shade']], ['c2', ['b.audio::play', 'b.audio::mix', 'b.audio::loop']]);

describe('ClusterNamer', () => {
  it('names the groups that are numbers after what they hold', () => {
    const names = new ClusterNamer().of(some());

    expect(names.get('c1')).not.toBe('c1');
    expect(names.get('c2')).not.toBe('c2');
  });

  it('gives the same names to the same groups, whatever was named in between', () => {
    const namer = new ClusterNamer();
    const first = new Map(namer.of(some()));

    namer.of(groups());
    namer.of(groups(['c9', ['x.y::z']]));

    expect(new Map(namer.of(some()))).toEqual(first);
    expect(new Map(new ClusterNamer().of(some()))).toEqual(first);
  });

  it('has no names without groups', () => {
    expect(new ClusterNamer().of(groups()).size).toBe(0);
  });
});
