import { Injectable, inject } from '@angular/core';

import type { CodeGraph } from '../core/graph/code-graph';
import { languagesOf } from '../core/projects/project-blocks';
import { type Placement, type PlacementOptions } from '../core/layout/placement';
import { PlacementClient } from '../core/layout/placement-client';
import type { PhysicsConfig } from '../core/visual-config';
import { ClusterService } from './cluster.service';
import { FilterService } from './filter.service';
import { PipelineService } from './pipeline.service';
import { VisualService } from './visual.service';

/** Room between two spheres, in node radii. */
const GAP = 1.5;

/** The worker laying graphs out, none where the page cannot start one. */
const startWorker = (): Worker | null =>
  typeof Worker === 'undefined' ? null : new Worker(new URL('../core/layout/placement.worker', import.meta.url), { type: 'module' });

/**
 * Where every node of the graph shown stands; worked out again only when the graph or the settings change, in a
 * worker so that the page never freezes meanwhile.
 */
@Injectable({ providedIn: 'root' })
export class PlacementService {
  private readonly pipeline = inject(PipelineService);
  private readonly visual = inject(VisualService);
  private readonly clusters = inject(ClusterService);
  private readonly filter = inject(FilterService);
  private shownMemo: { source: CodeGraph; relation: object | null; graph: CodeGraph } | null = null;
  private projectsMemo: { source: CodeGraph; projects: PlacementOptions['projects'] } | null = null;
  private readonly client = new PlacementClient(startWorker);
  private memo: { graph: CodeGraph; signature: string; placement: Placement } | null = null;
  private pending: { graph: CodeGraph; signature: string; placement: Promise<Placement | null> } | null = null;

  /**
   * The placement of the graph shown: at once when it is known, else a promise of it (null when another one was asked
   * for since); null when there is no graph.
   */
  placement(config: PhysicsConfig, tree?: PlacementOptions['tree']): Placement | Promise<Placement | null> | null {
    const source = this.pipeline.result()?.graph;
    if (!source) return null;
    const graph = this.shown(source);

    const unit = this.visual.layoutUnit();
    const { attribute, groupBy } = this.clusters.state();
    const options: PlacementOptions = {
      systems: config.constraints.systems,
      depth: config.constraints.sphericalDepth,
      unit,
      gap: GAP * unit * config.constraints.clusterSpacing,
      spacing: config.constraints.nodeSpacing,
      flat: config.constraints.flatClusters,
      flatOverrides: config.constraints.flatOverrides,
      projectBlocks: config.constraints.projectBlocks,
      languageSilos: config.constraints.languageSilos,
      orient: config.constraints.orient,
      tree,
      tables: config.layout === 'tables',
      vault: config.layout === 'vault',
      projects: this.projectsOf(),
      minSize: config.clusterMinSize,
      layerOf: config.constraints.layerOf,
      groupAttribute: groupBy === 'attribute' ? attribute : null,
      subgroupAttribute: groupBy === 'attribute' ? config.constraints.subAttribute : null,
    };
    const signature = JSON.stringify(options);
    if (this.memo?.graph === graph && this.memo.signature === signature) return this.memo.placement;

    if (this.pending?.graph === graph && this.pending.signature === signature) return this.pending.placement;

    const placement = this.client.place(graph, options, signature).then((placed) => {
      if (placed && this.pending?.placement === placement) this.memo = { graph, signature, placement: placed };
      return placed;
    });
    this.pending = { graph, signature, placement };
    return placement;
  }

  /** The projects of the whole code base, whatever the view keeps of it: the blocks are the same in every reading. */
  private projectsOf(): PlacementOptions['projects'] {
    const all = this.pipeline.scoped();
    if (!all) return [];
    if (this.projectsMemo?.source === all) return this.projectsMemo.projects;
    const own = new Map<string, string>();
    for (const node of all.nodes) {
      const project = node.attrs?.['project'];
      if (typeof project === 'string') own.set(node.id, project);
    }
    const projects = [...new Set(own.values())].sort().map((name) => [name, languagesOf(all, own, name)] as const);
    this.projectsMemo = { source: all, projects };
    return projects;
  }

  /** Only the nodes the view draws take room: those no relation reaches are left out of the graph. */
  private shown(source: CodeGraph): CodeGraph {
    const relation = this.filter.relation();
    const hierarchy = this.filter.hierarchy();
    if (!relation || !hierarchy) return source;
    if (this.shownMemo?.source === source && this.shownMemo.relation === relation) return this.shownMemo.graph;

    const ids = new Set([...relation.nodes, ...hierarchy.nodes]);
    const graph: CodeGraph = {
      ...source,
      nodes: source.nodes.filter((node) => ids.has(node.id)),
      edges: source.edges.filter((edge) => ids.has(edge.source) && ids.has(edge.target)),
    };
    this.shownMemo = { source, relation, graph };
    return graph;
  }
}
