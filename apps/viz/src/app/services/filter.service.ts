import { Injectable, computed, inject, linkedSignal, signal } from '@angular/core';

import {
  type CodeView,
  type EdgeKind,
  type NodeKind,
  type Selection,
  defaultSelection,
  remapKinds,
} from '../core/graph/code-graph';
import { GraphFilter, reduceNodes } from '../core/graph/graph-filter';
import { GraphModel } from '../core/graph/graph.model';
import type { Project } from '../core/graph/project';
import { ProjectService } from './project.service';

export type RuleKind = 'selected' | 'excluded';

const ruleKey = (kind: RuleKind, pattern: string) => `${kind}:${pattern}`;

@Injectable({ providedIn: 'root' })
export class FilterService {
  private readonly projects = inject(ProjectService);

  readonly pruneLevel = signal(4);

  /** Node kinds, edge kinds and heuristic edges shown; reset to the project's first view on every project change. */
  readonly nodeKinds = linkedSignal<Project | null, ReadonlySet<NodeKind>>({
    source: this.projects.project,
    computation: (project) => project?.defaultSelection().nodeKinds ?? new Set(),
  });
  readonly edgeKinds = linkedSignal<Project | null, ReadonlySet<EdgeKind>>({
    source: this.projects.project,
    computation: (project) => project?.defaultSelection().edgeKinds ?? new Set(),
  });
  readonly heuristic = linkedSignal<unknown, boolean>({
    source: this.projects.project,
    computation: () => true,
  });

  /** Nodes unticked in the filter tree. */
  readonly forbidden = linkedSignal<unknown, ReadonlySet<string>>({
    source: this.projects.project,
    computation: () => new Set(),
  });

  /** Project filter rules switched off in the config panel. */
  readonly disabledRules = linkedSignal<unknown, ReadonlySet<string>>({
    source: this.projects.project,
    computation: () => new Set(),
  });

  readonly rules = computed(() => {
    const filters = this.projects.project()?.filters;
    return {
      selected: filters?.selected ?? [],
      excluded: filters?.excluded ?? [],
      groups: filters?.groups ?? {},
    };
  });

  /** Relation after config rules and pruning, ignoring unticked nodes: what the filter tree displays. */
  readonly candidates = computed(() => this.build(new Set()));

  /** Relation actually displayed. */
  readonly relation = computed(() => this.build(this.forbidden()));

  readonly hierarchy = computed(() => {
    const relation = this.relation();
    return relation ? GraphModel.hierarchy(relation) : null;
  });

  isRuleEnabled(kind: RuleKind, pattern: string): boolean {
    return !this.disabledRules().has(ruleKey(kind, pattern));
  }

  setRuleEnabled(kind: RuleKind, pattern: string, enabled: boolean): void {
    this.disabledRules.update((disabled) => toggle(disabled, ruleKey(kind, pattern), !enabled));
  }

  toggleNodeKind(kind: NodeKind, enabled: boolean): void {
    this.nodeKinds.update((kinds) => toggle(kinds, kind, enabled));
  }

  toggleEdgeKind(kind: EdgeKind, enabled: boolean): void {
    this.edgeKinds.update((kinds) => toggle(kinds, kind, enabled));
  }

  applyView(view: CodeView | null): void {
    const graph = this.projects.project()?.graph;
    if (!graph) return;
    const selection = view ? defaultSelection(graph, view) : defaultSelection(graph, { name: 'all' });
    this.nodeKinds.set(selection.nodeKinds);
    this.edgeKinds.set(selection.edgeKinds);
  }

  setForbidden(nodes: Iterable<string>): void {
    this.forbidden.set(new Set(nodes));
  }

  private build(forbidden: ReadonlySet<string>): GraphModel | null {
    const project = this.projects.project();
    if (!project) return null;

    const { selected, excluded, groups } = this.rules();
    const enabled = (kind: RuleKind, patterns: string[]) =>
      patterns.filter((pattern) => this.isRuleEnabled(kind, pattern));

    const selection: Selection = {
      nodeKinds: this.nodeKinds(),
      edgeKinds: this.edgeKinds(),
      heuristic: this.heuristic(),
    };
    const { adjacency, kinds } = project.select(selection);
    const filtered = new GraphFilter(
      { selected: enabled('selected', selected), excluded: enabled('excluded', excluded), groups },
      forbidden,
    ).apply(adjacency);

    const depth = this.pruneLevel();
    const prune = (id: string) => id.split('.').slice(0, depth).join('.');
    return new GraphModel('relation', reduceNodes(filtered, prune), remapKinds(kinds, prune));
  }
}

function toggle<T>(set: ReadonlySet<T>, value: T, present: boolean): ReadonlySet<T> {
  const next = new Set(set);
  if (present) next.add(value);
  else next.delete(value);
  return next;
}
