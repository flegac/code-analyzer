import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';

import { sourcesOf } from '../../core/architecture/architecture';
import { type UsedSymbol, interfaceOf, mostUsedFolder } from '../../core/architecture/module-interface';
import { baseName, foldersOf, sourceFilesOf } from '../../core/architecture/sources';
import { PipelineService } from '../../services/pipeline.service';
import { ViewsService } from '../../services/views.service';
import { DRAWING_STYLES } from './drawing-styles';

/** The interface of one folder: who uses it on the left, what of it is used in the middle, what it needs on the right. */
@Component({
  selector: 'cv-module-interface',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="bar">
      <button type="button" (click)="views.choose('structure')">← Architecture</button>
      <label>Folder
        <select (change)="pick($any($event.target).value)">
          @for (folder of folders(); track folder) {
            <option [value]="folder" [selected]="folder === module()">{{ folder }}</option>
          }
        </select>
      </label>
    </div>
    <div class="columns">
      <section class="column">
        <h4>Used by ({{ reading().usedBy.length }})</h4>
        @for (side of reading().usedBy; track side.id) {
          <button type="button" class="item" [class.on]="side.id === neighbour()" [class.faded]="symbolUsers() && !symbolUsers()!.has(side.id)" (click)="pickNeighbour(side.id)">
            {{ side.id }}<span class="note">uses {{ side.symbols.length }}</span>
          </button>
        }
      </section>
      <section class="column">
        <h4>Used from outside ({{ reading().offered.length }})</h4>
        @for (group of offered(); track group.file) {
          <h5>{{ group.file }}</h5>
          @for (symbol of group.symbols; track symbol.id) {
            <div class="row">
              <button type="button" class="item" [class.on]="symbol.id === picked()?.id" (click)="pickSymbol(symbol)">
                <span class="kind">{{ symbol.kind }}</span>{{ symbol.name }}<span class="note">{{ symbol.users.length }}</span>
              </button>
              <button type="button" class="item go" title="Show its usages on the architecture" (click)="views.showUsages(symbol.id)">Usages</button>
            </div>
          }
        } @empty {
          <p class="note">Nothing of it is used from outside.</p>
        }
      </section>
      <section class="column">
        <h4>Depends on ({{ reading().dependsOn.length }})</h4>
        @for (side of reading().dependsOn; track side.id) {
          <h5>{{ side.id }}</h5>
          @for (symbol of side.symbols; track symbol.id) {
            <button type="button" class="item" title="Show its usages on the architecture" (click)="views.showUsages(symbol.id)">
              <span class="kind">{{ symbol.kind }}</span>{{ symbol.name }}
            </button>
          }
        }
      </section>
    </div>
  `,
  styles: [DRAWING_STYLES],
})
export class ModuleInterfaceView {
  private readonly pipeline = inject(PipelineService);
  protected readonly views = inject(ViewsService);

  private readonly skip = computed(() => (this.pipeline.hideTests() ? this.pipeline.testIds() : new Set<string>()));
  private readonly sources = computed(() => {
    const graph = this.pipeline.scoped();
    return graph ? { graph, files: sourceFilesOf(graph, this.skip()) } : null;
  });
  protected readonly folders = computed(() => foldersOf(this.sources()?.files.files ?? []));
  private readonly first = computed(() => {
    const graph = this.pipeline.scoped();
    const { files, imports } = graph ? sourcesOf(graph, this.skip()) : { files: [], imports: [] };
    return mostUsedFolder(this.folders(), files, imports);
  });
  protected readonly module = computed(() => {
    const asked = this.views.module();
    return asked !== null && this.folders().includes(asked) ? asked : this.first();
  });
  protected readonly reading = computed(() => {
    const [sources, module] = [this.sources(), this.module()];
    return sources && module !== null ? interfaceOf(sources.graph, sources.files, module) : { offered: [], usedBy: [], dependsOn: [] };
  });
  protected readonly neighbour = signal<string | null>(null);
  protected readonly picked = signal<UsedSymbol | null>(null);
  protected readonly symbolUsers = computed(() => {
    const symbol = this.picked();
    return symbol ? new Set(symbol.users) : null;
  });
  /** What is offered, by file, only what the picked neighbour uses. */
  protected readonly offered = computed(() => {
    const module = this.module() ?? '';
    const kept = this.reading().usedBy.find((side) => side.id === this.neighbour());
    const groups = new Map<string, UsedSymbol[]>();
    for (const symbol of kept?.symbols ?? this.reading().offered) {
      const file = symbol.file.slice(module.length + 1) || baseName(symbol.file);
      groups.set(file, [...(groups.get(file) ?? []), symbol]);
    }
    return [...groups].map(([file, symbols]) => ({ file, symbols }));
  });

  protected pick(module: string): void {
    this.views.module.set(module);
    this.neighbour.set(null);
    this.picked.set(null);
  }

  protected pickNeighbour(id: string): void {
    this.neighbour.set(this.neighbour() === id ? null : id);
  }

  protected pickSymbol(symbol: UsedSymbol): void {
    this.picked.set(this.picked()?.id === symbol.id ? null : symbol);
  }
}
