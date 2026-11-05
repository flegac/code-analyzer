import { Injectable, computed, inject, signal } from '@angular/core';

import type { CodeGraph, CodeView } from '../core/graph/code-graph';
import type { Project } from '../core/graph/project';
import type { Block, BlockStage, Params, PipelineResult } from '../core/pipeline/block';
import { keptKinds, withKinds } from '../core/pipeline/filter-presets';
import { DEFAULT_LIBRARIES, type LibraryOptions, withLibraries } from '../core/pipeline/libraries';
import { splitLanguages } from '../core/projects/language-split';
import { moveWithin, runPipeline, withoutClosedStructure } from '../core/pipeline/pipeline';
import type { DetailPreset } from '../core/pipeline/detail';
import { createBlock, seedBlocks, stageOfBlock, viewBlocks } from '../core/pipeline/registry';
import { ProjectService } from './project.service';

/** The blocks applied, in order, to the graph of the open project, and what comes out. */
@Injectable({ providedIn: 'root' })
export class PipelineService {
  private readonly projects = inject(ProjectService);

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
  readonly full = computed<PipelineResult | null>(() => {
    const scoped = this.scoped();
    return scoped ? runPipeline(scoped, this.stages().before) : null;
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
  readonly shownEdgeKinds = computed(() => keptKinds(this.blocks(), 'edge-kinds', this.edgeKinds()));

  /** Shows or hides the nodes (or the links) of a kind. */
  toggleKind(type: 'node-kinds' | 'edge-kinds', kind: string): void {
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

  /** Shows what the preset says: at most so many nodes and so many links per node, with blocks added when missing. */
  setDetail({ budget, linksPerNode }: DetailPreset): void {
    this.setBlock('auto-detail', { budget }, true);
    this.setBlock('strongest-links', linksPerNode > 0 ? { perNode: linksPerNode } : {}, linksPerNode > 0);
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
    this.blocks.set(seedBlocks(project.graph, project.filters));
  }

  add(type: string, params?: Params): void {
    this.blocks.update((blocks) => [...blocks, createBlock(type, params)]);
  }

  remove(id: string): void {
    this.blocks.update((blocks) => blocks.filter((block) => block.id !== id));
  }

  /** The blocks of one workflow stage, in order. */
  blocksIn(stage: BlockStage): readonly Block[] {
    return this.blocks().filter((block) => stageOfBlock(block.type) === stage);
  }

  /** Moves a block `offset` places (negative: earlier) among the blocks of its stage. */
  move(id: string, offset: number, stage: BlockStage): void {
    this.blocks.update((blocks) => moveWithin(blocks, id, offset, (block) => stageOfBlock(block.type) === stage));
  }

  setEnabled(id: string, enabled: boolean): void {
    this.update(id, (block) => ({ ...block, enabled }));
  }

  setParam(id: string, key: string, value: Params[string]): void {
    this.update(id, (block) => ({ ...block, params: { ...block.params, [key]: value } }));
  }

  /** Replaces the kind filters by those of `view`, keeping the other blocks. */
  applyView(view: CodeView): void {
    const project = this.projects.project();
    if (!project) return;
    const kindBlocks = new Set(['node-kinds', 'edge-kinds']);
    const others = this.blocks().filter((block) => !kindBlocks.has(block.type));
    const insertAt = Math.min(others.length, others.filter((block) => block.type === 'select-nodes').length);
    this.blocks.set([...others.slice(0, insertAt), ...viewBlocks(view), ...others.slice(insertAt)]);
  }

  clear(): void {
    this.blocks.set([]);
  }

  private update(id: string, change: (block: Block) => Block): void {
    this.blocks.update((blocks) => blocks.map((block) => (block.id === id ? change(block) : block)));
  }
}

const listOf = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []);
