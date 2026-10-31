import { Injectable, computed, inject, signal } from '@angular/core';

import type { CodeView } from '../core/graph/code-graph';
import type { Project } from '../core/graph/project';
import type { Block, Params, PipelineResult } from '../core/pipeline/block';
import { runPipeline } from '../core/pipeline/pipeline';
import { createBlock, seedBlocks, viewBlocks } from '../core/pipeline/registry';
import { ProjectService } from './project.service';

/** The blocks applied, in order, to the graph of the open project, and what comes out. */
@Injectable({ providedIn: 'root' })
export class PipelineService {
  private readonly projects = inject(ProjectService);

  readonly blocks = signal<readonly Block[]>([]);

  readonly result = computed<PipelineResult | null>(() => {
    const project = this.projects.project();
    return project ? runPipeline(project.graph, this.blocks()) : null;
  });

  /** The project as seen after the pipeline: what is displayed. */
  readonly output = computed<Project | null>(() => {
    const project = this.projects.project();
    const result = this.result();
    return project && result ? project.derive(result.graph) : null;
  });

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

  /** Moves a block `offset` places (negative: earlier). */
  move(id: string, offset: number): void {
    this.blocks.update((blocks) => {
      const from = blocks.findIndex((block) => block.id === id);
      const to = from + offset;
      if (from < 0 || to < 0 || to >= blocks.length) return blocks;
      const next = [...blocks];
      next.splice(to, 0, ...next.splice(from, 1));
      return next;
    });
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
