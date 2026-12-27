import { Injectable, inject } from '@angular/core';
import * as THREE from 'three';

import type { NodeKind } from '../../graph/model/code-graph';
import { labelPriority } from '../labels/label-priority';
import type { GraphNode } from '../../graph/model/graph-node';
import { AreaLabelLayer } from '../clusters/area-labels';
import { DEFAULT_LAYOUT_OPTIONS, type LabelCandidate, layoutLabels } from '../labels/label-layout';
import { GraphService } from '../../graph/services/graph.service';
import { ClusterFocusService } from '../../layout/clusters/services/cluster-focus.service';
import { PhysicsService } from '../../layout/placement/services/physics.service';
import { VisualService } from '../../views/services/visual.service';

const TICK_MS = 120;
/** A label under this height on screen cannot be read: the area labels speak for it. */
const MIN_READABLE_PX = 7;
/** Area labels are a little taller than the labels of the nodes they stand for. */
const AREA_LABEL_FACTOR = 1.4;
/** Offscreen margin kept, so labels do not pop in at the border. */
const SCREEN_MARGIN = 1.05;

/**
 * Picks the labels worth drawing in the current view. Containers and well connected nodes keep
 * theirs; where nodes crowd, the labels that do not fit are replaced by one label naming the area
 * (the package they share, or their main names). Runs a few times a second, and only when the
 * camera, the nodes or the settings changed.
 */
@Injectable({ providedIn: 'root' })
export class LabelService {
  private readonly graphs = inject(GraphService);
  private readonly visual = inject(VisualService);
  private readonly physics = inject(PhysicsService);
  private readonly focus = inject(ClusterFocusService);

  private layer: AreaLabelLayer | null = null;
  private timer: ReturnType<typeof setInterval> | undefined;
  private signature = '';
  private generation = 0;

  /** Starts watching the view; returns a function stopping it. */
  start(): () => void {
    const layer = new AreaLabelLayer();
    this.layer = layer;
    this.graphs.graph.scene().add(layer.group);
    this.timer = setInterval(() => this.tick(), TICK_MS);

    return () => {
      clearInterval(this.timer);
      this.graphs.graph.scene().remove(layer.group);
      layer.dispose();
      this.layer = null;
      this.signature = '';
    };
  }

  /** Forces a new placement at the next tick (new meshes, new data). */
  invalidate(): void {
    this.generation += 1;
  }

  private tick(): void {
    const layer = this.layer;
    if (!layer || !this.graphs.ready()) return;

    const camera = this.graphs.graph.camera() as THREE.PerspectiveCamera;
    const { text } = this.visual.config();
    const signature = [
      ...camera.matrixWorld.elements,
      this.generation,
      this.graphs.nodes().length,
      this.graphs.selected()?.id,
      this.physics.settled() ? 'still' : 'moving',
      text.declutter,
      text.areaLabels,
      text.labelSpacing,
      text.isVisible,
      this.focus.landmarks().size,
    ].join('|');
    if (signature === this.signature) return;
    this.signature = signature;

    if (!text.declutter || !text.isVisible) {
      for (const node of this.graphs.nodes()) node.meshes?.setLabelVisible(true);
      layer.clear();
      return;
    }
    this.place(layer, camera);
  }

  private place(layer: AreaLabelLayer, camera: THREE.PerspectiveCamera): void {
    const dom = this.graphs.graph.renderer().domElement;
    const width = dom.clientWidth;
    const height = dom.clientHeight;
    if (width === 0 || height === 0) return;
    const { text } = this.visual.config();

    const worldPerPixel = (distance: number) => (2 * Math.max(distance, 1) * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) / height;
    const selected = this.graphs.selected();
    const landmarks = this.focus.landmarks();
    const projected = new THREE.Vector3();
    const candidates: LabelCandidate[] = [];
    const sizes: number[] = [];

    for (const node of this.graphs.nodes()) {
      node.meshes?.emphasizeLabel?.(landmarks.has(node.id) ? LANDMARK_LABEL_FACTOR : 1);
      const size = node.meshes?.labelSize();
      if (!size) continue;
      projected.set(node.x, node.y, node.z);
      const distance = camera.position.distanceTo(projected);
      projected.project(camera);
      if (projected.z > 1 || Math.abs(projected.x) > SCREEN_MARGIN || Math.abs(projected.y) > SCREEN_MARGIN) continue;

      const pixel = worldPerPixel(distance);
      const labelHeight = size.height / pixel;
      sizes.push(size.height);
      candidates.push(candidateOf(node, {
        x: (projected.x * 0.5 + 0.5) * width,
        y: (-projected.y * 0.5 + 0.5) * height,
        width: size.width / pixel,
        height: labelHeight,
        legible: labelHeight >= MIN_READABLE_PX,
        pxPerWorld: 1 / pixel,
        pinned: node === selected || landmarks.has(node.id),
      }));
    }

    const areaWorldHeight = AREA_LABEL_FACTOR * median(sizes);
    const { shown, areas } = layoutLabels(candidates, {
      ...DEFAULT_LAYOUT_OPTIONS,
      spacing: text.labelSpacing,
      areaLabels: text.areaLabels && areaWorldHeight > 0,
      areaWorldHeight,
    });
    for (const node of this.graphs.nodes()) node.meshes?.setLabelVisible(shown.has(node.id));
    layer.update(areas, camera, areaWorldHeight);
  }
}

/** How much bigger the name of a landmark is drawn than the other labels. */
const LANDMARK_LABEL_FACTOR = 4;

function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function candidateOf(
  node: GraphNode,
  screen: Pick<LabelCandidate, 'x' | 'y' | 'width' | 'height' | 'legible' | 'pinned' | 'pxPerWorld'>,
): LabelCandidate {
  const kind = node.read<NodeKind>('kind') ?? 'symbol';
  const degree = node.readList('relation.in').length + node.readList('relation.out').length;
  const depth = node.id.split(/[.:/]+/).length;
  return {
    ...screen,
    id: node.id,
    priority: labelPriority(kind, degree, depth),
    path: node.id.split('::')[0],
    name: node.id.split(/::|\//).pop() ?? node.id,
    world: { x: node.x, y: node.y, z: node.z },
  };
}
