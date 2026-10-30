import { Injectable, computed, inject, linkedSignal, signal } from '@angular/core';

import { GraphFilter, reduceNodes } from '../core/graph/graph-filter';
import { GraphModel } from '../core/graph/graph.model';
import { ProjectService } from './project.service';

export type RuleKind = 'selected' | 'excluded';

const ruleKey = (kind: RuleKind, pattern: string) => `${kind}:${pattern}`;

@Injectable({ providedIn: 'root' })
export class FilterService {
  private readonly projects = inject(ProjectService);

  readonly pruneLevel = signal(4);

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

  setForbidden(nodes: Iterable<string>): void {
    this.forbidden.set(new Set(nodes));
  }

  private build(forbidden: ReadonlySet<string>): GraphModel | null {
    const project = this.projects.project();
    if (!project) return null;

    const { selected, excluded, groups } = this.rules();
    const enabled = (kind: RuleKind, patterns: string[]) =>
      patterns.filter((pattern) => this.isRuleEnabled(kind, pattern));

    const filtered = new GraphFilter(
      { selected: enabled('selected', selected), excluded: enabled('excluded', excluded), groups },
      forbidden,
    ).apply(project.relation);

    const depth = this.pruneLevel();
    return new GraphModel(
      'relation',
      reduceNodes(filtered, (id) => id.split('.').slice(0, depth).join('.')),
    );
  }
}

function toggle(set: ReadonlySet<string>, value: string, present: boolean): ReadonlySet<string> {
  const next = new Set(set);
  if (present) next.add(value);
  else next.delete(value);
  return next;
}
