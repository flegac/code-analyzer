import { Injectable, inject } from '@angular/core';
import * as THREE from 'three';

import { shortName } from '../../layout/clusters/operations/cluster-bounds';
import { type Figure, type FigureLink, type FigureNode, toHtml, toSvg } from '../operations/figure';
import { endpointId } from '../../graph/model/graph.model';
import type { GraphNode } from '../../graph/model/graph-node';
import { problemColor } from '../../analysis/operations/problem-color';
import { ClusterRelationsService } from '../../layout/clusters/services/cluster-relations.service';
import { GraphService } from '../../graph/services/graph.service';
import { PhysicsService } from '../../layout/placement/services/physics.service';
import { ProblemService } from '../../analysis/services/problem.service';
import { TabsService } from '../../workspace/services/tabs.service';
import { VisualService } from '../../views/services/visual.service';

const BACKGROUND = '#15171c';
const CLUSTER_COLOR = '#6b7a99';
const MIN_NODE_RADIUS = 1.5;

export type ExportFormat = 'svg' | 'html';

/** The view as it is on the screen, saved as a picture: the camera, the filters and the style decide what it shows. */
@Injectable({ providedIn: 'root' })
export class ExportService {
  private readonly graphs = inject(GraphService);
  private readonly physics = inject(PhysicsService);
  private readonly visual = inject(VisualService);
  private readonly problems = inject(ProblemService);
  private readonly relations = inject(ClusterRelationsService);
  private readonly tabs = inject(TabsService);

  hasView(): boolean {
    return this.graphs.ready() && this.graphs.nodes().length > 0;
  }

  save(format: ExportFormat): void {
    const figure = this.figure();
    const text = format === 'svg' ? toSvg(figure) : toHtml(figure);
    const type = format === 'svg' ? 'image/svg+xml' : 'text/html';
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([text], { type }));
    link.download = `${figure.title}.${format}`;
    link.click();
    URL.revokeObjectURL(link.href);
  }

  figure(): Figure {
    const graph = this.graphs.graph;
    const camera = graph.camera() as THREE.PerspectiveCamera;
    const canvas = graph.renderer().domElement;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    camera.updateMatrixWorld();
    const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
    const probe = new THREE.Vector3();

    const project = (at: { x: number; y: number; z: number }) => {
      probe.set(at.x, at.y, at.z).project(camera);
      return { x: ((probe.x + 1) / 2) * width, y: ((1 - probe.y) / 2) * height, inView: probe.z > -1 && probe.z < 1 };
    };
    /** How many pixels a length of the scene takes around `at`. */
    const pixels = (at: { x: number; y: number; z: number }, length: number): number => {
      const from = project(at);
      const to = project({ x: at.x + right.x * length, y: at.y + right.y * length, z: at.z + right.z * length });
      return Math.hypot(to.x - from.x, to.y - from.y);
    };
    const farthestFirst = <T extends { x: number; y: number; z: number }>(items: readonly T[]): T[] =>
      [...items].sort((a, b) => camera.position.distanceToSquared(probe.set(b.x, b.y, b.z)) - camera.position.distanceToSquared(probe.set(a.x, a.y, a.z)));

    const clusters = farthestFirst(this.physics.solarClusters().map((cluster) => ({ ...cluster.center, cluster }))).flatMap(({ cluster }) => {
      const at = project(cluster.center);
      return at.inView ? [{ x: at.x, y: at.y, radius: pixels(cluster.center, cluster.radius), color: CLUSTER_COLOR, name: shortName(cluster.id) }] : [];
    });

    const nodes = farthestFirst(this.graphs.nodes().filter((node) => Number.isFinite(node.x + node.y + node.z))).flatMap((node) => {
      const at = project(node);
      return at.inView ? [this.nodeShape(node, at, pixels(node, 1))] : [];
    });

    return { width, height, background: BACKGROUND, title: this.tabs.active()?.title ?? 'graph', clusters, links: this.linkShapes(project), nodes };
  }

  private nodeShape(node: GraphNode, at: { x: number; y: number }, perUnit: number): FigureNode {
    const color = node.read<string>('color') ?? '#ffffff';
    const label = this.visual.visibleText(node) ? this.visual.textFormatter(node.id.split('.')) : undefined;
    const card = node.meshes?.cardExtent?.();
    if (card) {
      const title = node.read<string>('title') ?? shortName(node.id);
      const stereotype = node.read<string>('stereotype') ?? undefined;
      return { ...at, radius: 0, color, label: title, card: { width: card.width * perUnit, height: card.height * perUnit, ...(stereotype ? { stereotype } : {}) } };
    }
    const radius = Math.max(MIN_NODE_RADIUS, (node.read<number>('radius') ?? 1) * perUnit * 0.5);
    return { ...at, radius, color, ...(label ? { label } : {}) };
  }

  private linkShapes(project: (at: { x: number; y: number; z: number }) => { x: number; y: number; inView: boolean }): FigureLink[] {
    const { links } = this.visual.config();
    if (links.width <= 0) return [];
    const shapes: FigureLink[] = [];
    for (const link of this.graphs.links()) {
      if (!links[link.label].isVisible || this.visual.hidesAcrossProjects(link) || this.relations.hidesLink(link)) continue;
      const source = this.graphs.findNode(endpointId(link.source));
      const target = this.graphs.findNode(endpointId(link.target));
      if (!source || !target) continue;
      const from = project(source);
      const to = project(target);
      if (!from.inView || !to.inView) continue;
      const inError = this.problems.judgesDirections() && link.label === 'relation';
      shapes.push({
        from,
        to,
        color: inError ? problemColor(this.problems.linkWeight(source.id, target.id)) : this.visual.linkColor(link),
        width: Math.max(0.5, this.visual.linkWidth(link)),
        opacity: links.opacity,
        arrow: link.label === 'relation',
      });
    }
    return shapes;
  }
}
