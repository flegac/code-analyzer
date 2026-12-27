import chroma from 'chroma-js';
import { describe, expect, it } from 'vitest';

import type { ProjectBlock } from '../../layout/clusters/operations/project-block';
import { vaultLayerColor } from '../../graph/model/vault';
import { boxColors } from '../nodes/attribute-colors';
import { framePalette, inBoxColors, inLayerColors } from './project-frames';

describe('framePalette', () => {
  it('gives a vault cluster the colour of what it holds, with a darker title band', () => {
    const link = framePalette('#ff5c7a');
    expect(link.frame).toBe('#ff5c7a');
    expect(chroma(link.band).luminance()).toBeLessThan(chroma(link.frame).luminance());

    const hub = framePalette('#4f8cff');
    expect(hub.frame).toBe('#4f8cff');
    expect(hub.band).not.toBe(link.band);
  });
});

describe('inLayerColors', () => {
  const block = (id: string, color?: string): ProjectBlock =>
    ({ id, label: id, languages: [], layer: 0, center: { x: 0, y: 0, z: 0 }, width: 1, height: 1, caption: { lines: [id], lineHeight: 1, band: 1, width: 1 }, depth: 0, nodeCount: 1, color }) as ProjectBlock;

  it('gives each layer box the very colour its arrows wear towards the other layers', () => {
    const boxes = inLayerColors([block('Raw Vault'), block('Information Mart', '#123456')]);
    expect(boxes.map((box) => box.color)).toEqual([vaultLayerColor('Raw Vault'), vaultLayerColor('Information Mart')]);
  });

  it('gives the box of a schema outside the vault the colour of the annex', () => {
    expect(inLayerColors([block('Other/crm')])[0].color).toBe(vaultLayerColor('Other'));
  });

  it('leaves alone a box that is no layer', () => {
    const other = block('somewhere');
    expect(inLayerColors([other])[0]).toBe(other);
  });
});

describe('inBoxColors', () => {
  const block = (id: string): ProjectBlock =>
    ({ id, label: id, languages: [], layer: 0, center: { x: 0, y: 0, z: 0 }, width: 1, height: 1, caption: { lines: [id], lineHeight: 1, band: 1, width: 1 }, depth: 0, nodeCount: 1 }) as ProjectBlock;

  it('gives each schema box the colour its links to the other schemas wear', () => {
    const boxes = inBoxColors([block('stock'), block('sales')]);
    const colors = boxColors(['sales', 'stock']);
    expect(boxes.map((box) => box.color)).toEqual([colors.get('stock'), colors.get('sales')]);
  });
});
