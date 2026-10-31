import type { PhysicsConfig, VisualConfig } from '../visual-config';

/** What has to be redone on screen after a configuration change, from the cheapest to the dearest. */
export type RenderStep = 'links' | 'metrics' | 'colors' | 'sizes' | 'meshes' | 'physics';

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

const textStyle = (config: VisualConfig) => ({ ...config.text, scaling: undefined });
const linkStyle = (config: VisualConfig) => ({ ...config.links, metrics: undefined });

/** Steps made necessary by the difference between two visual configurations. */
export function visualSteps(previous: VisualConfig, next: VisualConfig): Set<RenderStep> {
  const steps = new Set<RenderStep>();

  if (previous.mesh.isVisible !== next.mesh.isVisible) steps.add('meshes');
  if (previous.mesh.scaling !== next.mesh.scaling || previous.mesh.size !== next.mesh.size) steps.add('sizes');
  if (previous.mesh.color !== next.mesh.color) steps.add('colors');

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
export function physicsSteps(previous: PhysicsConfig, next: PhysicsConfig): Set<RenderStep> {
  return same(previous, next) ? new Set() : new Set<RenderStep>(['physics']);
}
