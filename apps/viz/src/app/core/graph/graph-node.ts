/** What the scene keeps of a node, as the graph sees it: the render layer provides it. */
export interface NodeMeshes {
  setLabelVisible(visible: boolean): void;
  labelSize(): { width: number; height: number } | null;
  recolor(color: string): void;
  resize(radius: number): void;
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
