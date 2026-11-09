import { describe, expect, it } from 'vitest';

import type { CodeEdge, CodeGraph, CodeNode, NodeKind } from '../../graph/code-graph';
import { splitByAccess } from './field-affinity';

const node = (id: string, kind: NodeKind, parent: string | null): CodeNode => ({ id, kind, name: id.split(/::|\//).pop(), parent });
const edge = (source: string, target: string, kind: CodeEdge['kind']): CodeEdge => ({ source, target, kind });
const graph = (nodes: CodeNode[], edges: CodeEdge[]): CodeGraph =>
  ({ schema: 'code-graph/3', meta: { name: 't', languages: [], root: '.', generator: { name: 't', version: '0' }, generatedAt: '', format: 0 }, nodes, edges }) as CodeGraph;

const options = { typeKinds: new Set(['class']), minFields: 4, minGroup: 2, minSimilarity: 0.2, resolution: 1, writeWeight: 2, exactOnly: true };

const T = 'm.rs::Body';
const fields = ['posX', 'posY', 'massKg', 'massDensity', 'dead'].map((name) => `${T}/${name}`);

const body = graph(
  [
    node('m.rs', 'module', null),
    node(T, 'class', 'm.rs'),
    ...fields.map((id) => node(id, 'field', T)),
    node(`${T}/move`, 'method', T),
    node(`${T}/weigh`, 'method', T),
    node('m.rs::render', 'function', 'm.rs'),
  ],
  [
    edge('m.rs', T, 'contains'),
    ...fields.map((id) => edge(T, id, 'contains')),
    edge(T, `${T}/move`, 'contains'),
    edge(T, `${T}/weigh`, 'contains'),
    edge(`${T}/move`, fields[0], 'reads'),
    edge(`${T}/move`, fields[1], 'writes'),
    edge('m.rs::render', fields[0], 'reads'),
    edge('m.rs::render', fields[1], 'reads'),
    edge(`${T}/weigh`, fields[2], 'reads'),
    edge(`${T}/weigh`, fields[3], 'reads'),
  ],
);

describe('splitByAccess', () => {
  const result = splitByAccess(body, options);
  const cards = result.graph.nodes.filter((n) => n.attrs?.['of'] === T);

  it('draws apart the fields that are not used together, and the ones nobody uses', () => {
    expect(result.types).toBe(1);
    expect(cards.map((card) => card.attrs?.['stereotype']).sort()).toEqual(['part', 'part', 'unused']);
    const unused = cards.find((card) => card.attrs?.['stereotype'] === 'unused');
    expect(unused?.attrs?.['dataIds']).toBe(`${T}/dead`);
    expect(result.unused).toBe(1);
  });

  it('gives each method to the fields it uses most', () => {
    const position = cards.find((card) => String(card.attrs?.['dataIds']).includes('posX'));
    const mass = cards.find((card) => String(card.attrs?.['dataIds']).includes('massKg'));
    expect(position?.attrs?.['operationIds']).toBe(`${T}/move`);
    expect(mass?.attrs?.['operationIds']).toBe(`${T}/weigh`);
    expect(position?.attrs?.['dataIds']).not.toContain('mass');
  });

  it('keeps what is outside the type, with its links to the cards', () => {
    const ids = result.graph.nodes.map((n) => n.id);
    expect(ids).toContain('m.rs::render');
    expect(ids).not.toContain(T);
    const position = cards.find((card) => String(card.attrs?.['dataIds']).includes('posX'))!;
    expect(result.graph.edges).toContainEqual(expect.objectContaining({ source: 'm.rs::render', target: position.id, kind: 'reads' }));
  });

  it('puts the cards of a type in the file of the type, none inside another', () => {
    expect(cards.every((card) => card.parent === 'm.rs')).toBe(true);
    const contained = result.graph.edges.filter((e) => e.kind === 'contains' && e.source === 'm.rs').map((e) => e.target);
    expect(contained.sort()).toEqual(cards.map((card) => card.id).sort());
    expect(result.graph.edges.some((e) => e.kind === 'contains' && cards.some((c) => c.id === e.source))).toBe(false);
  });

  it('leaves alone a type whose fields are all used together, or with too few fields', () => {
    expect(splitByAccess(body, { ...options, minFields: 6 }).types).toBe(0);
    const together = graph(
      body.nodes.filter((n) => n.id !== fields[4]),
      body.edges.filter((e) => e.target !== fields[4] && e.source !== fields[4]).concat([edge(`${T}/move`, fields[2], 'reads'), edge(`${T}/move`, fields[3], 'reads'), edge(`${T}/weigh`, fields[0], 'reads'), edge(`${T}/weigh`, fields[1], 'reads')]),
    );
    expect(splitByAccess(together, options).types).toBe(0);
  });

  it('keeps the types that split when only those are asked for', () => {
    expect(splitByAccess(body, options, true).types).toBe(result.types);
  });
});
