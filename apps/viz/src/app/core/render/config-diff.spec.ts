import { describe, expect, it } from 'vitest';

import { DEFAULT_PHYSICS_CONFIG, DEFAULT_VISUAL_CONFIG, type PhysicsConfig, type VisualConfig } from '../../views/model/visual-config';
import { physicsSteps, visualSteps } from './config-diff';

const visual = (patch: (config: VisualConfig) => void): VisualConfig => {
  const copy = structuredClone(DEFAULT_VISUAL_CONFIG);
  patch(copy);
  return copy;
};

const steps = (patch: (config: VisualConfig) => void) => [...visualSteps(DEFAULT_VISUAL_CONFIG, visual(patch))].sort();

describe('visualSteps', () => {
  it('does nothing when nothing changed', () => {
    expect(visualSteps(DEFAULT_VISUAL_CONFIG, structuredClone(DEFAULT_VISUAL_CONFIG)).size).toBe(0);
  });

  it('only restyles the links for a link setting', () => {
    expect(steps((c) => (c.links.opacity = 0.9))).toEqual(['links']);
    expect(steps((c) => (c.links.relation.color = '#00ff00'))).toEqual(['links']);
    expect(steps((c) => (c.links.width = 3))).toEqual(['links']);
  });

  it('restyles the links when the way they are drawn changes', () => {
    expect(steps((c) => (c.links.curve.straight = true))).toEqual(['links']);
    expect(steps((c) => (c.links.curve.orthogonal = true))).toEqual(['links']);
    expect(steps((c) => (c.links.curve.tension = 0.5))).toEqual(['links']);
    expect(steps((c) => (c.links.curve.twists = true))).toEqual(['links']);
  });

  it('rebuilds the meshes when the hierarchy links appear, since they reach nodes of their own', () => {
    expect(steps((c) => (c.links.hierarchy.isVisible = !c.links.hierarchy.isVisible))).toEqual(['links', 'meshes']);
  });

  it('resizes without rebuilding for the scales and the radius attribute', () => {
    expect(steps((c) => (c.mesh.scaling = 0.8))).toEqual(['sizes']);
    expect(steps((c) => (c.text.scaling = 0.8))).toEqual(['sizes']);
    expect(steps((c) => (c.mesh.size = 'lines'))).toEqual(['sizes']);
  });

  it('recolours for the colour attribute', () => {
    expect(steps((c) => (c.mesh.color = 'kind'))).toEqual(['colors']);
  });

  it('rebuilds the meshes when what is drawn changes', () => {
    expect(steps((c) => (c.mesh.isVisible = false))).toEqual(['meshes']);
    expect(steps((c) => (c.text.showClass = false))).toEqual(['meshes']);
    expect(steps((c) => (c.text.fontSize = 32))).toEqual(['meshes']);
  });

  it('repaints, resizes or rebuilds according to what changed in a type style', () => {
    expect(steps((c) => (c.types.styles['method'].color = '#00ff00'))).toEqual(['colors']);
    expect(steps((c) => (c.types.styles['method'].size = 2))).toEqual(['sizes']);
    expect(steps((c) => (c.types.styles['method'].shape = 'square'))).toEqual(['meshes']);
  });

  it('redoes colours, sizes and meshes when kinds are merged or the colouring changes', () => {
    expect(steps((c) => (c.types.merge.data = true))).toEqual(['colors', 'meshes', 'sizes']);
    expect(steps((c) => (c.types.colorBy = 'group'))).toEqual(['colors', 'meshes', 'sizes']);
  });

  it('leaves the meshes alone when only the placement of labels changes', () => {
    expect(steps((c) => (c.text.declutter = false))).toEqual([]);
    expect(steps((c) => (c.text.areaLabels = false))).toEqual([]);
    expect(steps((c) => (c.text.labelSpacing = 2))).toEqual([]);
  });

  it('recomputes the metrics, which drive sizes and link colours', () => {
    expect(steps((c) => (c.links.metrics = 'cycles'))).toEqual(['links', 'metrics', 'sizes']);
  });
});

describe('physicsSteps', () => {
  it('restarts the simulation on any change', () => {
    const changed: PhysicsConfig = { ...DEFAULT_PHYSICS_CONFIG, layout: 'radial' };

    expect([...physicsSteps(DEFAULT_PHYSICS_CONFIG, changed)]).toEqual(['physics']);
    expect(physicsSteps(DEFAULT_PHYSICS_CONFIG, { ...DEFAULT_PHYSICS_CONFIG }).size).toBe(0);
  });

  it('does not restart it to show or hide the spheres', () => {
    const hidden: PhysicsConfig = { ...DEFAULT_PHYSICS_CONFIG, constraints: { ...DEFAULT_PHYSICS_CONFIG.constraints, showSpheres: false } };

    expect(physicsSteps(DEFAULT_PHYSICS_CONFIG, hidden).size).toBe(0);
  });
});

describe('sphere colours', () => {
  it('do not restart the simulation', () => {
    const next: PhysicsConfig = { ...DEFAULT_PHYSICS_CONFIG, constraints: { ...DEFAULT_PHYSICS_CONFIG.constraints, sphereColors: 'levels' } };
    expect(physicsSteps(DEFAULT_PHYSICS_CONFIG, next).size).toBe(0);
  });
});
