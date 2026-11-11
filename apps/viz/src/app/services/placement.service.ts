import { Injectable, inject } from '@angular/core';

import type { CodeGraph } from '../core/graph/code-graph';
import { languagesOf } from '../core/projects/project-blocks';
import { addTests } from '../core/layout/place-tests';
import { type Placement, type PlacementOptions } from '../core/layout/placement';
import { placeWithoutTests } from '../core/layout/place-projects';
import { splitTests } from '../core/graph/test-nodes';
import type { PhysicsConfig } from '../core/visual-config';
import { ClusterService } from './cluster.service';
import { FilterService } from './filter.service';
import { PipelineService } from './pipeline.service';
import { VisualService } from './visual.service';

/** Room between two spheres, in node radii. */
const GAP = 1.5;

/** Where every node of the graph shown stands; worked out again only when the graph or the settings change. */
@Injectable({ providedIn: 'root' })
export class PlacementService {
  private readonly pipeline = inject(PipelineService);
  private readonly visual = inject(VisualService);
  private readonly clusters = inject(ClusterService);
  private readonly filter = inject(FilterService);
  private shownMemo: { source: CodeGraph; relation: object | null; graph: CodeGraph } | null = null;
  private projectsMemo: { source: CodeGraph; projects: PlacementOptions['projects'] } | null = null;
  private codeMemo: { rest: CodeGraph; signature: string; placement: Placement } | null = null;
  private memo: { graph: CodeGraph; signature: string; placement: Placement } | null = null;

  placement(config: PhysicsConfig, tree?: PlacementOptions['tree']): Placement | null {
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
      projects: this.projectsOf(),
      minSize: config.clusterMinSize,
      layerOf: config.constraints.layerOf,
      groupAttribute: groupBy === 'attribute' ? attribute : null,
      subgroupAttribute: groupBy === 'attribute' ? config.constraints.subAttribute : null,
    };
    const signature = JSON.stringify(options);
    if (this.memo?.graph === graph && this.memo.signature === signature) return this.memo.placement;

    const { rest, tests } = splitTests(graph);
    const base = this.codePlacement(rest, options, signature);
    const placement = tests.length === 0 ? base : addTests(base, tests, graph.edges, options.unit);
    this.memo = { graph, signature, placement };
    return placement;
  }

  /** The layout of the code without its tests: kept while the code is the same, so that showing the tests again moves nothing. */
  private codePlacement(rest: CodeGraph, options: PlacementOptions, signature: string): Placement {
    const known = this.codeMemo;
    if (known && known.signature === signature && sameItems(known.rest.nodes, rest.nodes) && sameItems(known.rest.edges, rest.edges)) return known.placement;
    const placement = placeWithoutTests(rest, options);
    this.codeMemo = { rest, signature, placement };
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

const sameItems = <T>(a: readonly T[], b: readonly T[]): boolean => a.length === b.length && a.every((item, index) => item === b[index]);
