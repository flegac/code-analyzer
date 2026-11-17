import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import type { ProjectBlock } from '../cluster/project-block';
import { GraphNode } from '../graph/graph-node';
import { layerBoxId, layerTargets } from './layer-links';
import { GUTTER, linkCurve } from './link-span';

const block = (id: string, x: number, height = 30): ProjectBlock =>
  ({ id, label: id, languages: [], layer: 0, center: { x, y: 0, z: 0 }, width: 40, height, depth: 0, nodeCount: 1, caption: {} }) as unknown as ProjectBlock;
const card = (id: string, layer: string, x = 0, y = 0): GraphNode => {
  const node = new GraphNode(id, { x, y, z: 0 });
  node.write('vaultLayer', layer);
  return node;
};

describe('layerTargets', () => {
  const targetOf = layerTargets(
    [block('Staging', -100), block('Raw Vault', 0), block('Information Mart', 200), block('Business Vault', 100, 60), block('Reference', 300)],
    (node) => node.read<string>('vaultLayer'),
  );

  it('reaches the card itself in the same layer or the next one', () => {
    const [mart, bv, hub] = [card('mart', 'Information Mart'), card('sat', 'Business Vault'), card('hub', 'Raw Vault')];
    expect(targetOf(mart, bv)).toEqual({ source: mart, target: bv });
    expect(targetOf(bv, hub)).toEqual({ source: bv, target: hub });
    const other = card('other', 'Raw Vault');
    expect(targetOf(hub, other)).toEqual({ source: hub, target: other });
  });

  it('points from the later layer to the earlier one, whichever refers to the other', () => {
    const [stg, hub] = [card('stg', 'Staging'), card('hub', 'Raw Vault')];
    expect(targetOf(stg, hub)).toEqual({ source: hub, target: stg });
  });

  it('keeps the links to the layers beside the flow as they are', () => {
    const [mart, ref] = [card('mart', 'Information Mart'), card('ref', 'Reference')];
    expect(targetOf(mart, ref)).toEqual({ source: mart, target: ref });
  });

  it('stops at the box of a layer further away, a stand-in as big as the box', () => {
    const mart = card('mart', 'Information Mart');
    const { source, target } = targetOf(mart, card('hub', 'Raw Vault'));
    expect(source).toBe(mart);
    expect(target.id).toBe(layerBoxId('Raw Vault'));
    expect([target.x, target.y]).toEqual([0, 0]);
    expect(target.meshes?.cardExtent?.()).toEqual({ width: 40, height: 30 });
    // turned round first: staging to the mart becomes the mart to the box of staging
    expect(targetOf(card('stg', 'Staging'), mart).target.id).toBe(layerBoxId('Staging'));
  });

  it('reaches the box from below, under the boxes between', () => {
    const axes = { right: new THREE.Vector3(1, 0, 0), up: new THREE.Vector3(0, 1, 0) };
    const { source, target } = targetOf(card('mart', 'Information Mart', 200, 10), card('hub', 'Raw Vault'));
    const curve = new THREE.CubicBezierCurve3(new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3());
    linkCurve(source, target, axes, 1, curve, true);
    // on the bottom side of the raw vault, in the half facing the mart, heading up
    expect(curve.v3.y).toBeCloseTo(-15);
    expect(curve.v3.x).toBeCloseTo(10);
    expect(curve.v2.y).toBeLessThan(curve.v3.y);
    // its middle under the business vault, the tallest box between
    expect(curve.getPoint(0.5).y).toBeCloseTo(-30 - GUTTER);
  });
});
