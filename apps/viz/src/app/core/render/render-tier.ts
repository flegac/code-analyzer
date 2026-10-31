export interface RenderTier {
  name: 'full' | 'light' | 'lean' | 'minimal';
  /** Most nodes given a label at all; the others have none to draw or to hide. */
  labelBudget: number;
  /** The force keeping the nodes of a cluster apart costs the square of the cluster. */
  clusterForce: boolean;
  /** Ticks of the simulation before it stops. */
  cooldownTicks: number;
  /** Moving dots on the links. */
  particles: boolean;
}

/** What drawing a graph of this size costs, so that a big one stays smooth: less text, less physics, no animation. */
export function renderTier(nodes: number, links: number): RenderTier {
  const weight = nodes + links / 2;
  if (weight <= 800) return { name: 'full', labelBudget: Infinity, clusterForce: true, cooldownTicks: 500, particles: true };
  if (weight <= 2500) return { name: 'light', labelBudget: 800, clusterForce: true, cooldownTicks: 400, particles: true };
  if (weight <= 6000) return { name: 'lean', labelBudget: 300, clusterForce: false, cooldownTicks: 250, particles: false };
  return { name: 'minimal', labelBudget: 120, clusterForce: false, cooldownTicks: 150, particles: false };
}
