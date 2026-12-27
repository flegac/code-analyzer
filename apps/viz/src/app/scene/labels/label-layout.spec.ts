import { describe, expect, it } from 'vitest';

import { DEFAULT_LAYOUT_OPTIONS, type LabelCandidate, describeArea, layoutLabels } from './label-layout';

const label = (id: string, x: number, y: number, extra: Partial<LabelCandidate> = {}): LabelCandidate => ({
  id,
  x,
  y,
  width: 80,
  height: 16,
  priority: 1,
  path: id.split('::')[0],
  name: id.split('::').pop() ?? id,
  world: { x, y, z: 0 },
  pinned: false,
  legible: true,
  pxPerWorld: 1,
  ...extra,
});

describe('layoutLabels', () => {
  it('shows every label that does not overlap another', () => {
    const { shown, areas } = layoutLabels([label('a', 0, 0), label('b', 200, 0), label('c', 0, 100)]);

    expect([...shown].sort()).toEqual(['a', 'b', 'c']);
    expect(areas).toEqual([]);
  });

  it('keeps the most important of two overlapping labels', () => {
    const { shown } = layoutLabels([label('low', 0, 0, { priority: 1 }), label('high', 10, 4, { priority: 5 })]);

    expect([...shown]).toEqual(['high']);
  });

  it('always shows a pinned label', () => {
    const { shown } = layoutLabels([label('big', 0, 0, { priority: 9 }), label('picked', 5, 0, { pinned: true })]);

    expect(shown.has('picked')).toBe(true);
  });

  it('leaves labels too small to read to the area labels', () => {
    const tiny = ['a', 'b', 'c'].map((id, i) => label(`pkg.mod::${id}`, i * 5, 0, { legible: false }));

    const { shown, areas } = layoutLabels(tiny);

    expect(shown.size).toBe(0);
    expect(areas).toHaveLength(1);
    expect(areas[0].members).toBe(3);
    expect(areas[0].text).toBe('mod (3)');
  });

  it('sums a crowded zone up by its common package, clear of the label that stays', () => {
    const crowd = ['a', 'b', 'c', 'd', 'e'].map((name, i) => label(`app.ui.catalog.${name}`, 400 + i, 300, { priority: 10 - i }));

    const { shown, areas } = layoutLabels(crowd);

    expect(shown.size).toBe(1);
    expect(areas).toHaveLength(1);
    expect(areas[0].text).toBe('catalog › b · c · d… (4)');
    expect(areas[0].dy).not.toBe(0);
  });

  it('names a mixed zone by its main labels', () => {
    const mixed = [
      label('x.one', 400, 300, { priority: 9, name: 'one' }),
      label('y.two', 402, 300, { priority: 8, name: 'two' }),
      label('z.three', 404, 300, { priority: 7, name: 'three' }),
      label('w.four', 406, 300, { priority: 6, name: 'four' }),
    ];

    expect(describeArea(mixed.slice(1))).toBe('two · three · four');
  });

  it('needs enough hidden nodes in a zone for an area label', () => {
    const few = [label('q.a', 700, 700, { priority: 3 }), label('q.b', 701, 700), label('q.c', 702, 700)];

    expect(layoutLabels(few).areas).toEqual([]);
  });

  it('tells apart two areas ending the same way by giving more of their package', () => {
    const crowd = (root: string, x: number) =>
      ['m1', 'm2', 'm3', 'm4'].map((name, i) => label(`${root}.x.core.${name}`, x + i, 300, { priority: 10 - i }));

    const { areas } = layoutLabels([...crowd('a', 100), ...crowd('b', 900)]);

    expect(areas.map((area) => area.text).sort()).toEqual(['a.x.core › m2 · m3 · m4 (3)', 'b.x.core › m2 · m3 · m4 (3)']);
  });

  it('draws area labels smaller as they get farther, and not at all when too small', () => {
    const crowd = (pxPerWorld: number) =>
      ['a', 'b', 'c', 'd'].map((name, i) => label(`app.${name}`, 400 + i, 300, { priority: 9 - i, pxPerWorld }));

    const near = layoutLabels(crowd(1)).areas[0];
    const far = layoutLabels(crowd(0.5)).areas[0];

    expect(near.height).toBe(22);
    expect(far.height).toBe(11);
    expect(layoutLabels(crowd(0.1)).areas).toEqual([]);
  });

  it('can do without area labels', () => {
    const crowd = ['a', 'b', 'c', 'd'].map((name, i) => label(`app.${name}`, 400 + i, 300));

    expect(layoutLabels(crowd, { ...DEFAULT_LAYOUT_OPTIONS, areaLabels: false }).areas).toEqual([]);
  });
});

describe('describeArea', () => {
  const at = (path: string) => label(path, 0, 0, { path });

  it('keeps the end of the package the nodes share, then the branches they spread over', () => {
    expect(describeArea([at('apps.viz.ui.catalog.a'), at('apps.viz.ui.catalog.b')])).toBe('ui.catalog › a · b');
  });

  it('leaves out the package every visible label shares', () => {
    const members = ['a', 'b'].map((name) => at(`apps.viz.src.app.ui.catalog.${name}`));

    expect(describeArea(members, ['apps', 'viz', 'src', 'app'])).toBe('ui.catalog › a · b');
    expect(describeArea(members, ['apps', 'viz', 'src', 'app', 'ui', 'catalog'])).toBe('catalog › a · b');
  });

  it('uses the module itself when the nodes are its members', () => {
    const members = ['m::A/x', 'm::A/y'].map((id) => label(id, 0, 0, { path: 'pkg.model' }));

    expect(describeArea(members)).toBe('pkg.model');
  });
});
