import { NODE_KINDS, type NodeKind, ROLE_OF } from '../graph/code-graph';
import { freeLayers } from '../visual-config';

/** Spheres, innermost first, and the sphere each kind is bound to (0: shared among them). */
export interface SphereLayout {
  depth: number;
  layerOf: Record<string, number>;
}

const ROLE_SPHERE: Record<string, number> = { data: 1, transformation: 2, container: 3, unknown: 3 };

/** Data inside, the operations around it, the containers outside. */
export function layersByRole(): SphereLayout {
  const layerOf = freeLayers();
  for (const kind of NODE_KINDS) layerOf[kind] = ROLE_SPHERE[ROLE_OF[kind as NodeKind]];
  return { depth: 3, layerOf };
}

/** Every kind shared among the spheres by connectivity. */
export function layersByConnectivity(depth: number): SphereLayout {
  return { depth, layerOf: freeLayers() };
}
