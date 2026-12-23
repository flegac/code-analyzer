import { describe, expect, it } from 'vitest';

import type { CodeGraph, CodeNode } from '../graph/code-graph';
import { type PlacementOptions, placeGraph } from './placement';

const options: PlacementOptions = { systems: 'auto', depth: 2, unit: 2, gap: 10, minSize: 2, layerOf: {}, groupAttribute: null };

const node = (id: string, kind: CodeNode['kind'] = 'function', attrs: CodeNode['attrs'] = {}): CodeNode => ({ id, kind, attrs });
const graphOf = (nodes: CodeNode[], edges: CodeGraph['edges'] = []): CodeGraph => ({ schema: 'code-graph/3', meta: {} as never, nodes, edges, views: [] });

/** Two folders of three functions each. */
const folders = () => {
  const ids = ['a.m1::f', 'a.m1::g', 'a.m1::h', 'b.m2::f', 'b.m2::g', 'b.m2::h'];
  return graphOf(ids.map((id) => node(id)), [{ source: 'a.m1::f', target: 'b.m2::f', kind: 'calls' }]);
};

describe('placeGraph', () => {
  it('gives every node a place, the same one each time', () => {
    const first = placeGraph(folders(), options);
    const second = placeGraph(folders(), options);

    expect(first.positions.size).toBe(6);
    for (const [id, at] of first.positions) {
      expect(Number.isFinite(at.x + at.y + at.z)).toBe(true);
      expect(second.positions.get(id)).toEqual(at);
    }
  });

  it('puts the nodes of different folders around different centres', () => {
    const placement = placeGraph(folders(), options);

    const a = placement.systemOf('a.m1::f');
    const b = placement.systemOf('b.m2::f');
    expect(a).toBeDefined();
    expect(b).toBeDefined();
    expect(a).not.toBe(b);
    expect(placement.systemOf('a.m1::g')).toBe(a);
  });

  it('keeps a node on the sphere its kind is bound to', () => {
    const graph = graphOf([node('a.m::d', 'field'), node('a.m::op1'), node('a.m::op2'), node('b.n::d', 'field'), node('b.n::op1'), node('b.n::op2')]);

    const placement = placeGraph(graph, { ...options, layerOf: { field: 1, function: 2 } });

    for (const id of ['a.m::d', 'a.m::op1']) {
      const system = placement.systemOf(id)!;
      const at = placement.positions.get(id)!;
      const radius = Math.hypot(at.x - system.center.x, at.y - system.center.y, at.z - system.center.z);
      expect(radius).toBeCloseTo(id.endsWith('::d') ? system.radii[0] : system.radii[1]);
    }
  });

  it('puts the communities on spheres of their own when the clusters are those', () => {
    const graph = graphOf(
      ['x1', 'x2', 'x3', 'y1', 'y2', 'y3'].map((id) => node(id, 'function', { cluster: id.startsWith('x') ? 'X' : 'Y' })),
      [{ source: 'x1', target: 'x2', kind: 'calls' }, { source: 'y1', target: 'y2', kind: 'calls' }],
    );

    const placement = placeGraph(graph, { ...options, systems: 'cluster', groupAttribute: 'cluster' });

    expect(placement.kind).toBe('cluster');
    expect(placement.systemOf('x1')).toBe(placement.systemOf('x3'));
    expect(placement.systemOf('x1')).not.toBe(placement.systemOf('y1'));
  });

  it('draws a closed part at the middle of what is inside it', () => {
    const placement = placeGraph(folders(), options);

    const inside = ['a.m1::f', 'a.m1::g', 'a.m1::h'].map((id) => placement.positions.get(id)!);
    const middle = placement.positionOf('a.m1', true)!;

    expect(middle.x).toBeCloseTo(inside.reduce((sum, at) => sum + at.x, 0) / 3);
    expect(placement.positionOf('a.m1::f')).toEqual(placement.positions.get('a.m1::f'));
  });

  it('is a single system when the graph has nothing to tell apart', () => {
    const placement = placeGraph(graphOf([node('a'), node('b'), node('c')]), options);

    expect(placement.kind).toBe('whole');
    expect(placement.systems).toHaveLength(1);
  });

  it('moves the clusters further apart when given more room', () => {
    const apart = (gap: number) => {
      const { systems } = placeGraph(folders(), { ...options, gap });
      return Math.hypot(systems[0].center.x - systems[1].center.x, systems[0].center.y - systems[1].center.y, systems[0].center.z - systems[1].center.z);
    };

    expect(apart(40)).toBeGreaterThan(apart(10));
  });

  it('keeps the centres of the clusters in one plane when asked', () => {
    const ids = Array.from({ length: 8 }, (_, folder) => Array.from({ length: 4 }, (_, index) => `f${folder}.m::n${index}`)).flat();

    const { systems } = placeGraph(graphOf(ids.map((id) => node(id))), { ...options, flat: true });

    expect(systems.length).toBeGreaterThan(2);
    for (const system of systems) expect(system.center.z).toBeCloseTo(0);
  });

  describe('with data classes', () => {
    const clustered = (cluster: string, count: number): CodeNode[] => [
      { id: `model.${cluster}`, kind: 'model', attrs: { cluster, occupies: 5 } },
      ...Array.from({ length: count }, (_, index) => node(`${cluster}::op${index}`, 'function', { cluster })),
    ];
    const graph = () => graphOf([...clustered('1', 6), ...clustered('2', 6)]);
    const classOptions: PlacementOptions = { ...options, systems: 'cluster', groupAttribute: 'cluster', layerOf: { model: 1, function: 2 } };

    it('puts a data class at the middle of its system, with the operations around it', () => {
      const placement = placeGraph(graph(), classOptions);

      for (const cluster of ['1', '2']) {
        const system = placement.systemOf(`model.${cluster}`)!;
        const at = placement.positions.get(`model.${cluster}`)!;
        expect(Math.hypot(at.x - system.center.x, at.y - system.center.y, at.z - system.center.z)).toBeCloseTo(0, 6);
        const op = placement.positions.get(`${cluster}::op0`)!;
        expect(Math.hypot(op.x - system.center.x, op.y - system.center.y, op.z - system.center.z)).toBeGreaterThan(0);
      }
    });

    it('keeps the room of the data the class stands for in the spheres', () => {
      const sized = (occupies: number) => graphOf([...clustered('1', 6), ...clustered('2', 6)].map((n) => (n.kind === 'model' ? { ...n, attrs: { ...n.attrs, occupies } } : n)));
      const withClass = placeGraph(sized(60), classOptions);
      const alone = placeGraph(sized(1), classOptions);

      const radius = (placement: ReturnType<typeof placeGraph>) => Math.max(...placement.systemOf('1::op0')!.radii);
      expect(radius(withClass)).toBeGreaterThan(radius(alone));
    });

    it('puts the data class right under the service class of a cluster, clear of it', () => {
      const pair = (cluster: string): CodeNode[] => [
        { id: `model.${cluster}`, kind: 'model', attrs: { cluster, occupies: 5, cardWidth: 4, cardHeight: 3 } },
        { id: `service.${cluster}`, kind: 'service', attrs: { cluster, occupies: 5, cardWidth: 6, cardHeight: 3 } },
      ];
      const placement = placeGraph(graphOf([...pair('1'), ...pair('2')]), { ...classOptions, layerOf: { model: 1, service: 1 } });

      for (const cluster of ['1', '2']) {
        const model = placement.positions.get(`model.${cluster}`)!;
        const service = placement.positions.get(`service.${cluster}`)!;
        expect(model.x).toBeCloseTo(service.x);
        expect(service.y - model.y).toBeGreaterThanOrEqual((3 + 3) / 2 * options.unit);
      }
    });

    it('spreads the classes that share a system so that they do not overlap', () => {
      const shared = graphOf([
        { id: 'model.1.a', kind: 'model', attrs: { cluster: '1', occupies: 5 } },
        { id: 'model.1.b', kind: 'model', attrs: { cluster: '1', occupies: 5 } },
        ...Array.from({ length: 6 }, (_, index) => node(`1::op${index}`, 'function', { cluster: '1' })),
        ...clustered('2', 6),
      ]);

      const placement = placeGraph(shared, classOptions);
      const a = placement.positions.get('model.1.a')!;
      const b = placement.positions.get('model.1.b')!;
      expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(0);
    });
  });
});

describe('placement of several sub-projects', () => {
  const inProject = (id: string, project: string): CodeNode => ({ id, kind: 'function', attrs: { project } });
  const graph: CodeGraph = graphOf(
    [inProject('a', 'api'), inProject('b', 'api'), inProject('c', 'web'), inProject('d', 'web')],
    [
      { source: 'a', target: 'b', kind: 'calls' },
      { source: 'c', target: 'd', kind: 'calls' },
      { source: 'c', target: 'a', kind: 'calls' },
    ],
  );
  const options: PlacementOptions = { systems: 'whole', depth: 1, unit: 4, gap: 6, minSize: 2, layerOf: {}, groupAttribute: null };

  it('puts each project in a block of its own, the one that uses the other first', () => {
    const placement = placeGraph(graph, options);
    const [web, api] = ['web', 'api'].map((id) => placement.blocks.find((block) => block.id === id)!);

    expect(placement.blocks).toHaveLength(2);
    expect(web.layer).toBe(0);
    expect(api.layer).toBe(1);
    // above it, or left of it when the stack is folded into columns
    expect(web.center.y > api.center.y || web.center.x < api.center.x).toBe(true);
  });

  it('keeps the nodes of a project inside its block', () => {
    const placement = placeGraph(graph, options);
    for (const block of placement.blocks) {
      for (const node of graph.nodes.filter((candidate) => candidate.attrs?.['project'] === block.id)) {
        const at = placement.positionOf(node.id)!;
        expect(Math.abs(at.x - block.center.x)).toBeLessThanOrEqual(block.width / 2);
        expect(Math.abs(at.y - block.center.y)).toBeLessThanOrEqual(block.height / 2);
      }
    }
  });

  it('puts the data types of code in a box per language, laid out inside each one', () => {
    const type = (id: string, project: string, file: string): CodeNode => ({
      id,
      kind: 'class',
      loc: { file, line: 1 },
      attrs: { project, cardWidth: 4, cardHeight: 8 },
    });
    const graph = graphOf(
      [type('r1', 'app · Rust', 'src/r1.rs'), type('r2', 'app · Rust', 'src/r2.rs'), type('t1', 'app · TypeScript', 'src/t1.ts'), type('t2', 'app · TypeScript', 'src/t2.ts')],
      [
        { source: 'r2', target: 'r1', kind: 'type_of' },
        { source: 't2', target: 't1', kind: 'type_of' },
      ],
    );
    const placement = placeGraph(graph, { ...options, tables: true, languageSilos: true });

    expect(placement.blocks).toHaveLength(2);
    expect(placement.languageBoxes.map((box) => box.language).sort()).toEqual(['Rust', 'TypeScript']);
    for (const node of graph.nodes) {
      const block = placement.blocks.find((candidate) => candidate.id === node.attrs?.['project'])!;
      const at = placement.positionOf(node.id)!;
      expect(Math.abs(at.x - block.center.x)).toBeLessThanOrEqual(block.width / 2);
      expect(Math.abs(at.y - block.center.y)).toBeLessThanOrEqual(block.height / 2);
    }
  });

  it('lays the graph out as a whole when told not to, or when it has a single project', () => {
    expect(placeGraph(graph, { ...options, projectBlocks: false }).blocks).toEqual([]);
    expect(placeGraph({ ...graph, nodes: graph.nodes.filter((n) => n.attrs?.['project'] === 'api') }, options).blocks).toEqual([]);
  });

  it('keeps the links between blocks from running through other blocks', () => {
    const layered: CodeGraph = graphOf(
      [inProject('w1', 'web'), inProject('w2', 'web'), inProject('c1', 'core'), inProject('c2', 'core'), inProject('d1', 'db'), inProject('d2', 'db')],
      [
        { source: 'w1', target: 'w2', kind: 'calls' },
        { source: 'c1', target: 'c2', kind: 'calls' },
        { source: 'd1', target: 'd2', kind: 'calls' },
        { source: 'w1', target: 'c1', kind: 'calls' },
        { source: 'c2', target: 'd1', kind: 'calls' },
        { source: 'w2', target: 'd2', kind: 'calls' },
      ],
    );
    const placement = placeGraph(layered, options);
    const edge = layered.edges.find((candidate) => candidate.source === 'w2' && candidate.target === 'd2')!;
    const from = placement.positionOf(edge.source)!;
    const to = placement.positionOf(edge.target)!;
    const middle = placement.blocks.find((block) => block.id === 'core')!;
    const crosses = [0, 0.25, 0.5, 0.75, 1].some((t) => {
      const x = from.x + t * (to.x - from.x);
      const y = from.y + t * (to.y - from.y);
      return Math.abs(x - middle.center.x) < middle.width / 2 && Math.abs(y - middle.center.y) < middle.height / 2;
    });
    expect(crosses).toBe(false);
  });

  it('keeps an empty block for a project the view shows nothing of', () => {
    const onlyApi = { ...graph, nodes: graph.nodes.filter((n) => n.attrs?.['project'] === 'api'), edges: [graph.edges[0]] };
    const placement = placeGraph(onlyApi, { ...options, projects: [['api', ['Rust']], ['web', ['TypeScript']]] });
    const web = placement.blocks.find((block) => block.id === 'web')!;

    expect(placement.blocks.map((block) => block.id).sort()).toEqual(['api', 'web']);
    expect(web.nodeCount).toBe(0);
    expect(web.languages).toEqual(['TypeScript']);
    expect(web.width).toBeGreaterThan(0);
  });

  it('folds an empty block to its title', () => {
    const onlyApi = { ...graph, nodes: graph.nodes.filter((n) => n.attrs?.['project'] === 'api'), edges: [graph.edges[0]] };
    const placement = placeGraph(onlyApi, { ...options, projects: [['api', ['Rust']], ['web', ['TypeScript']]] });
    const [api, web] = ['api', 'web'].map((id) => placement.blocks.find((block) => block.id === id)!);

    expect(web.height).toBeCloseTo(web.caption.band);
    expect(web.height).toBeLessThan(api.height);
  });
});
