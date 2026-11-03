import { describe, expect, it } from 'vitest';

import { nameClusters, wordsOf } from './cluster-names';

const ids = (prefix: string, names: string[]) => names.map((name) => `python.engine.src.engine.${prefix}::${name}`);

describe('wordsOf', () => {
  it('cuts an id at its separators and at the capitals of its names', () => {
    expect([...wordsOf('a.b::MeshController/update_all')]).toEqual(['mesh', 'controller', 'update', 'all']);
    expect([...wordsOf('src.http2Client::XMLParser')]).toEqual(['http2', 'client', 'xml', 'parser']);
  });

  it('leaves out numbers and the words that are never meaningful', () => {
    expect([...wordsOf('src.main.index::get_123')]).toEqual([]);
  });
});

describe('nameClusters', () => {
  const groups = new Map<string, string[]>([
    ['1', ids('mesh', ['MeshGraph', 'MeshBuilder', 'mesh_vertices', 'spawn_mesh', 'mesh_edges', 'Skeleton'])],
    ['2', ids('water', ['WaterService', 'sea_level', 'wave_height', 'WaveField', 'river_flow', 'sea_color'])],
    ['3', ids('terrain', ['TerrainChunk', 'terrain_noise', 'chunk_loader', 'TerrainBrush', 'terrain_edit', 'brush_size'])],
  ]);

  it('names a cluster after the words most of its nodes share', () => {
    const names = nameClusters(groups);

    expect(names.get('1')).toBe('mesh');
    expect(names.get('2')).toMatch(/water|sea|wave/);
    expect(names.get('3')).toContain('terrain');
  });

  it('leaves out the root package that every node has', () => {
    for (const name of nameClusters(groups).values()) {
      for (const word of ['python', 'engine']) expect(name.split(', ')).not.toContain(word);
    }
  });

  it('uses as few words as it can, three at the most', () => {
    const names = nameClusters(groups);

    expect(names.get('1')?.split(', ')).toHaveLength(1);
    for (const name of names.values()) expect(name.split(', ').length).toBeLessThanOrEqual(3);
  });

  it('adds a word only when it brings in nodes the first leaves out', () => {
    const mixed = new Map([
      ['a', ['x.cache::Get', 'x.cache::Put', 'x.cache::Evict', 'x.cache::Size', 'x.queue::Push', 'x.queue::Pop', 'x.queue::Peek', 'x.queue::Size']],
      ['b', ['y.audio::Play', 'y.audio::Stop', 'y.audio::Mix', 'y.audio::Gain']],
      ['c', ['z.render::Draw', 'z.render::Clear', 'z.render::Flush', 'z.render::Blit']],
      ['d', ['w.network::Send', 'w.network::Recv', 'w.network::Open', 'w.network::Close']],
    ]);

    const names = nameClusters(mixed);

    expect(names.get('a')?.split(', ').sort()).toEqual(['cache', 'queue']);
    expect(names.get('b')).toBe('audio');
  });

  it('never gives two clusters the same name', () => {
    const twins = new Map([
      ['1', ['p.mesh::A', 'p.mesh::B', 'p.mesh::C', 'p.mesh::D', 'p.other::E']],
      ['2', ['q.mesh::F', 'q.mesh::G', 'q.mesh::H', 'q.mesh::I', 'q.thing::J']],
    ]);

    const names = [...nameClusters(twins).values()];

    expect(new Set(names).size).toBe(2);
  });

  it('names a lone cluster by what most of its nodes share, short of the root package', () => {
    const lone = new Map([['1', ['app.render::Draw', 'app.render::Clear', 'app.render::Flush', 'app.audio::Play']]]);

    expect(nameClusters(lone).get('1')).toBe('render');
  });

  it('falls back to a number when nothing stands out, and is deterministic', () => {
    const vague = new Map([['7', ['a::x']], ['8', ['b::y']]]);

    expect(nameClusters(vague).get('7')).toMatch(/\S/);
    expect(nameClusters(groups)).toEqual(nameClusters(groups));
  });
});
