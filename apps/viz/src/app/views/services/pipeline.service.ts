import { Injectable, computed, inject, signal } from '@angular/core';

import type { CodeGraph } from '../../graph/model/code-graph';
import type { Project } from '../../graph/model/project';
import { isTestNode } from '../../graph/model/test-nodes';
import type { Block, Params, PipelineResult } from '../operations/block';
import { keptKinds, withKinds } from '../operations/filter-presets';
import { DEFAULT_LIBRARIES, type LibraryOptions, withLibraries } from '../operations/libraries';
import { splitLanguages } from '../../layout/clusters/spheres/language-split';
import { foldVaultClusters } from '../operations/datamodel/vault-fold';
import { runPipeline, withoutClosedStructure } from '../operations/pipeline';
import { createBlock, seedBlocks } from '../operations/registry';
import { ProjectService } from '../../workspace/services/project.service';
import { VaultFoldService } from './vault-fold.service';

/** The blocks applied, in order, to the graph of the open project, and what comes out. */
@Injectable({ providedIn: 'root' })
export class PipelineService {
  private readonly projects = inject(ProjectService);
  private readonly folds = inject(VaultFoldService);

  readonly blocks = signal<readonly Block[]>([]);
  /** Whether the code outside the project (libraries) is shown. Applied before the blocks. */
  readonly libraries = signal<LibraryOptions>(DEFAULT_LIBRARIES);

  /** Whether a project written in several languages is shown as one block per language. */
  readonly splitLanguages = signal(true);

  /** The project's graph with the libraries left out (by default): what the blocks, the clusters and the tree work on. */
  readonly scoped = computed<CodeGraph | null>(() => {
    const project = this.projects.project();
    if (!project) return null;
    const graph = withLibraries(project.graph, this.libraries());
    return this.splitLanguages() ? splitLanguages(graph) : graph;
  });

  /** The blocks before the level of detail, which the layout is worked out on, and those from it on. */
  private readonly stages = computed(() => {
    const blocks = this.blocks();
    const cut = blocks.findIndex((block) => block.type === 'auto-detail' && block.enabled);
    return cut < 0 ? { before: blocks, after: [] as readonly Block[] } : { before: blocks.slice(0, cut), after: blocks.slice(cut) };
  });

  /** What the blocks leave before the level of detail: everything the view could show, the layout's input. */
  /** What the blocks leave before the vault clusters are folded: the clusters to choose from. */
  readonly unfolded = computed<PipelineResult | null>(() => {
    const scoped = this.scoped();
    return scoped ? runPipeline(scoped, this.stages().before) : null;
  });

  readonly full = computed<PipelineResult | null>(() => {
    const result = this.unfolded();
    if (!result) return null;
    // hub/link clusters shown as one card: the layout then sees the same short graph as the view
    const folded = this.folds.folded();
    return folded.size > 0 ? { ...result, graph: foldVaultClusters(result.graph, folded) } : result;
  });

  readonly result = computed<PipelineResult | null>(() => {
    const full = this.full();
    if (!full) return null;
    const { after } = this.stages();
    if (after.length === 0) return full;
    const rest = runPipeline(full.graph, after);
    return { graph: withoutClosedStructure(rest.graph, this.blocks()), steps: [...full.steps, ...rest.steps] };
  });

  /** The project as seen after the pipeline: what is displayed. */
  readonly output = computed<Project | null>(() => {
    const project = this.projects.project();
    const result = this.result();
    return project && result ? project.derive(result.graph) : null;
  });

  /** The most nodes shown, from the level-of-detail block; null when there is none. */
  readonly detail = computed(() => {
    const block = this.blocks().find((candidate) => candidate.type === 'auto-detail' && candidate.enabled);
    return block ? Number(block.params['budget'] ?? 0) : null;
  });

  /** How many nodes of each kind the graph has, before the blocks. */
  readonly nodeKinds = computed<ReadonlyMap<string, number>>(() => {
    const counts = new Map<string, number>();
    for (const node of this.scoped()?.nodes ?? []) counts.set(node.kind, (counts.get(node.kind) ?? 0) + 1);
    return counts;
  });

  /** The kinds of link (other than the hierarchy) the graph has, before the blocks. */
  readonly edgeKinds = computed<readonly string[]>(() => [...new Set((this.scoped()?.edges ?? []).map((edge) => edge.kind).filter((kind) => kind !== 'contains'))]);

  /** The kinds of node and of link the blocks let through. */
  readonly shownNodeKinds = computed(() => keptKinds(this.blocks(), 'node-kinds', [...this.nodeKinds().keys()]));
  /** The kinds of link the blocks let through, and those of them unticked since: hidden, not yet taken out of the layout. */
  readonly hiddenEdgeKinds = signal<ReadonlySet<string>>(new Set());
  readonly shownEdgeKinds = computed(() => keptKinds(this.blocks(), 'edge-kinds', this.edgeKinds()).filter((kind) => !this.hiddenEdgeKinds().has(kind)));

  /** The tests of the code (marked by the parser), and whether the view leaves them out. */
  readonly testIds = computed<ReadonlySet<string>>(() => new Set((this.scoped()?.nodes ?? []).filter(isTestNode).map((node) => node.id)));
  readonly hideTests = signal(true);

  /** The blocks as a new layout will take them: the kinds of link unticked are out of the filter. */
  readonly effectiveBlocks = computed(() => (this.hiddenEdgeKinds().size === 0 ? this.blocks() : withKinds(this.blocks(), 'edge-kinds', this.shownEdgeKinds())));

  /** Takes the unticked kinds of link out of the filter: the layout is worked out again without them. */
  commitHiddenKinds(): void {
    if (this.hiddenEdgeKinds().size === 0) return;
    this.blocks.set(this.effectiveBlocks());
    this.hiddenEdgeKinds.set(new Set());
  }

  /** Shows or hides the nodes (or the links) of a kind. */
  toggleKind(type: 'node-kinds' | 'edge-kinds', kind: string): void {
    if (type === 'edge-kinds' && keptKinds(this.blocks(), type, this.edgeKinds()).includes(kind)) {
      // a kind the layout was worked out with: only its links are shown or hidden, nothing moves
      this.hiddenEdgeKinds.update((hidden) => new Set(hidden.has(kind) ? [...hidden].filter((other) => other !== kind) : [...hidden, kind]));
      return;
    }
    const all = type === 'node-kinds' ? [...this.nodeKinds().keys()] : this.edgeKinds();
    const shown = new Set(keptKinds(this.blocks(), type, all));
    if (shown.has(kind)) shown.delete(kind);
    else shown.add(kind);
    this.blocks.update((blocks) => withKinds(blocks, type, all.filter((candidate) => shown.has(candidate))));
  }

  /** The folders, files or classes the view is narrowed to (none: the whole graph). */
  readonly focus = computed<readonly string[]>(() => {
    const block = this.blocks().find((candidate) => candidate.type === 'within-clusters' && candidate.enabled);
    return block ? listOf(block.params['ids']) : [];
  });

  /** Narrows the view to what is inside `ids` (none: back to the whole graph), before the level of detail applies. */
  setFocus(ids: readonly string[]): void {
    const existing = this.blocks().find((block) => block.type === 'within-clusters');
    if (ids.length === 0) {
      if (existing) this.remove(existing.id);
      return;
    }
    if (existing) {
      this.blocks.update((blocks) => blocks.map((block) => (block === existing ? { ...block, enabled: true, params: { ...block.params, ids: [...ids] } } : block)));
      return;
    }
    const block = createBlock('within-clusters', { ids: [...ids] });
    this.blocks.update((blocks) => {
      const detail = blocks.findIndex((candidate) => candidate.type === 'auto-detail');
      return detail < 0 ? [...blocks, block] : [...blocks.slice(0, detail), block, ...blocks.slice(detail)];
    });
  }

  /** Shows at most `budget` nodes (0: no limit), leaving the links per node as they are. */
  setMaxNodes(budget: number): void {
    this.setBlock('auto-detail', { budget }, true);
  }

  /** Updates the first block of the type, adds one when wanted and missing, switches it off when not wanted. */
  private setBlock(type: string, params: Params, wanted: boolean): void {
    const existing = this.blocks().find((block) => block.type === type);
    if (!existing) {
      if (wanted) this.add(type, params);
      return;
    }
    this.blocks.update((blocks) => blocks.map((block) => (block === existing ? { ...block, enabled: wanted, params: { ...block.params, ...params } } : block)));
  }

  /** The pipeline a project starts with. */
  reset(project: Project): void {
    this.hiddenEdgeKinds.set(new Set());
    this.hideTests.set(true);
    this.blocks.set(seedBlocks(project.graph, project.filters));
  }

  add(type: string, params?: Params): void {
    this.blocks.update((blocks) => [...blocks, createBlock(type, params)]);
  }

  /** The parameters of the first block of `type`, as the pipeline runs it. */
  paramsOf(type: string): Params {
    return this.blocks().find((block) => block.type === type)?.params ?? {};
  }

  /** Changes some parameters of the blocks of `type`. */
  setParams(type: string, patch: Params): void {
    this.blocks.update((blocks) => blocks.map((block) => (block.type === type ? { ...block, params: { ...block.params, ...patch } } : block)));
  }

  remove(id: string): void {
    this.blocks.update((blocks) => blocks.filter((block) => block.id !== id));
  }

  clear(): void {
    this.blocks.set([]);
  }
}

const listOf = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []);
