import { Injectable, effect, inject, signal, untracked } from '@angular/core';

import { ProjectService } from '../../workspace/services/project.service';

/** Which hub/link clusters are shown as one card, in the current session only. */
@Injectable({ providedIn: 'root' })
export class VaultFoldService {
  private readonly projects = inject(ProjectService);

  readonly folded = signal<ReadonlySet<string>>(new Set());

  constructor() {
    // another project does not keep the clusters of the one before
    effect(() => {
      this.projects.project();
      untracked(() => this.clear());
    });
  }

  isFolded(cluster: string): boolean {
    return this.folded().has(cluster);
  }

  toggle(cluster: string): void {
    const next = new Set(this.folded());
    if (!next.delete(cluster)) next.add(cluster);
    this.folded.set(next);
  }

  /** Shows all the given clusters as one card, or opens them all when given none. */
  foldAll(clusters: Iterable<string>): void {
    this.folded.set(new Set(clusters));
  }

  clear(): void {
    if (this.folded().size > 0) this.folded.set(new Set());
  }
}
