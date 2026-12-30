import type { Raycaster } from 'three';

/** What the scene keeps of a node, as the graph sees it: the render layer provides it. */
export interface NodeMeshes {
  /** Takes the node out of the drawing, or puts it back, its objects being kept. */
  setDrawn?(drawn: boolean): void;
  /** Scales what is drawn, for a node shown bigger or smaller than it is. */
  setZoom?(zoom: number): void;
  setLabelVisible(visible: boolean): void;
  labelSize(): { width: number; height: number } | null;
  /** Draws the label bigger (the name of a landmark) or back at its usual size. */
  emphasizeLabel?(factor: number): void;
  recolor(color: string): void;
  resize(radius: number): void;
  /** Size in the scene of the card the node is drawn as; absent for a plain node. */
  cardExtent?(): { width: number; height: number } | null;
  /** True for the border of a cluster: a link inside it is not crossing it, the frame holds the cards it joins. */
  isFrame?: boolean;
  /** How far above the middle of the card the row listing `member` stands, in the scene; null when no row lists it. */
  rowOffset?(member: string): number | null;
  /** Opens or closes a card shown by its name, when the ray is on its button. */
  toggle?(raycaster: Raycaster): boolean;
  /** The id of the member (field, operation) listed in the card under the ray, if the node is a card. */
  pick?(raycaster: Raycaster): string | null;
}

export class GraphNode {
  x = NaN;
  y = NaN;
  z = NaN;
  fx?: number | undefined;
  fy?: number | undefined;
  fz?: number | undefined;
  /** Velocity, kept by the d3 simulation. */
  vx?: number | undefined;
  vy?: number | undefined;
  vz?: number | undefined;
  meshes: NodeMeshes | null = null;
  /** False until the node has a position of its own (kept from before, or laid out). */
  placed = false;

  private readonly data = new Map<string, unknown>();

  constructor(
    readonly id: string,
    previous?: Pick<GraphNode, 'x' | 'y' | 'z'>,
  ) {
    if (previous) {
      this.x = previous.x;
      this.y = previous.y;
      this.z = previous.z;
      this.placed = Number.isFinite(previous.x + previous.y + previous.z);
    }
  }

  read<T = unknown>(label: string | null): T | null {
    if (label === null) return null;
    return (this.data.get(label) as T | undefined) ?? null;
  }

  readList(label: string): string[] {
    return this.read<string[]>(label) ?? [];
  }

  write(label: string, value: unknown): void {
    this.data.set(label, value);
  }

  readAll(): Record<string, unknown> {
    return Object.fromEntries(this.data);
  }
}
