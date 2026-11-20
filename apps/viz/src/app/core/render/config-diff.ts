import type { PhysicsConfig, VisualConfig } from '../visual-config';
import type { TypesConfig } from './node-style';

/** What has to be redone on screen after a configuration change, from the cheapest to the dearest. */
export type RenderStep = 'links' | 'metrics' | 'colors' | 'sizes' | 'meshes' | 'physics';

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

const styles = (types: TypesConfig) => Object.entries(types.styles);

/** Shapes live in the meshes, colors and sizes only need a repaint. */
function typeSteps(previous: TypesConfig, next: TypesConfig): RenderStep[] {
  if (previous.colorBy !== next.colorBy || !same(previous.merge, next.merge)) return ['colors', 'sizes', 'meshes'];
  const steps = new Set<RenderStep>();
  const before = new Map(styles(previous));
  for (const [key, style] of styles(next)) {
    const old = before.get(key);
    if (old === undefined || old.shape !== style.shape) steps.add('meshes');
    if (old?.color !== style.color) steps.add('colors');
    if (old?.size !== style.size) steps.add('sizes');
  }
  return [...steps];
}

/** Label placement is redone by the label service on its own: it never needs the meshes rebuilt. */
const textStyle = (config: VisualConfig) => ({
  ...config.text,
  scaling: undefined,
  declutter: undefined,
  areaLabels: undefined,
  labelSpacing: undefined,
});
const linkStyle = (config: VisualConfig) => ({ ...config.links, metrics: undefined });

/** Steps made necessary by the difference between two visual configurations. */
export function visualSteps(previous: VisualConfig, next: VisualConfig): Set<RenderStep> {
  const steps = new Set<RenderStep>();

  // a node only linked by the hierarchy is drawn while those links are
  if (previous.mesh.isVisible !== next.mesh.isVisible || previous.links.hierarchy.isVisible !== next.links.hierarchy.isVisible) steps.add('meshes');
  if (previous.mesh.scaling !== next.mesh.scaling || previous.mesh.size !== next.mesh.size) steps.add('sizes');
  if (previous.mesh.color !== next.mesh.color) steps.add('colors');
  for (const step of typeSteps(previous.types, next.types)) steps.add(step);

  if (previous.text.scaling !== next.text.scaling) steps.add('sizes');
  if (!same(textStyle(previous), textStyle(next))) steps.add('meshes');

  if (previous.links.metrics !== next.links.metrics) {
    steps.add('metrics');
    steps.add('sizes');
    steps.add('links');
  }
  if (!same(linkStyle(previous), linkStyle(next))) steps.add('links');

  return steps;
}

/** Any change of the physics or of the layout restarts the simulation. */
/** What the simulation depends on: drawing the spheres and the clusters is not part of it. */
const behaviour = (config: PhysicsConfig) => ({
  ...config,
  showClusters: undefined,
  showClusterNames: undefined,
  clusterMinSize: undefined,
  constraints: { ...config.constraints, showSpheres: undefined, sphereColors: undefined },
});

export function physicsSteps(previous: PhysicsConfig, next: PhysicsConfig): Set<RenderStep> {
  const steps = same(behaviour(previous), behaviour(next)) ? new Set<RenderStep>() : new Set<RenderStep>(['physics']);
  // a flat view draws its links across the cards, a spatial one draws them straight
  if (previous.constraints.flatClusters !== next.constraints.flatClusters) steps.add('links');
  return steps;
}
