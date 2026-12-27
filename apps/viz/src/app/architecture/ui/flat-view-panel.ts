import { ChangeDetectionStrategy, Component, computed, effect, type ElementRef, inject, signal, viewChild } from '@angular/core';

import { type ActionTarget } from '../../shell/model/action';
import { CARD, type FlatCard, type FlatLink, flatViewOf, RELATIONS, type Relation } from '../operations/flat-view';
import { sourceFilesOf } from '../operations/sources';
import { shortName } from '../../layout/clusters/operations/cluster-bounds';
import { ActionService } from '../../shell/services/actions.service';
import { ClusterStoreService } from '../../layout/clusters/services/cluster-store.service';
import { ClusterLevelsService } from '../../layout/clusters/services/cluster-levels.service';
import { ClusterNavigationService } from '../../layout/clusters/services/cluster-navigation.service';
import { CodeService } from '../../workspace/services/code.service';
import { LayoutService } from '../../shell/services/layout.service';
import { PhysicsService } from '../../layout/placement/services/physics.service';
import { PipelineService } from '../../views/services/pipeline.service';
import { SelectionService } from '../../scene/services/selection.service';

/** The actions of the selection offered above the drawing: moving around, and reading the code. */
const OFFERED = /\.(parent|previous|next|code)$/;
const MARGIN = 40;
/** The drawing is never shown bigger than this many times its own size. */
const CLOSEST = 0.25;

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** What the cluster looked at holds, flat, over the scene: a card per thing and one kind of relation between them. */
@Component({
  selector: 'cv-flat-view',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="panel">
      <strong [title]="title()">{{ title() }}</strong>
      @for (action of moves(); track action.id) {
        <button type="button" [title]="action.hint" (click)="actions.run(action.id, selections.current()!)">{{ action.glyph }} {{ action.label }}</button>
      }
      <span class="relations" role="group" aria-label="Relation shown">
        @for (one of relations; track one.id) {
          @let count = view()?.counts?.get(one.id) ?? 0;
          <button type="button" [class.on]="relation() === one.id" [attr.aria-pressed]="relation() === one.id" [disabled]="count === 0 && relation() !== one.id" (click)="relation.set(one.id)">
            {{ one.label }} <small>{{ count }}</small>
          </button>
        }
      </span>
      <button type="button" title="Show the whole drawing" (click)="box.set(null)">Fit</button>
      <button type="button" title="Back to the scene" (click)="layout.flatOpen.set(false)">× Close</button>
    </header>
    @if (view(); as view) {
      <svg #svg [attr.viewBox]="viewBox()" (wheel)="zoom($event)" (pointerdown)="grab($event)" (pointermove)="drag($event)" (pointerup)="grabbed = null" (pointerleave)="grabbed = null">
        <defs>
          <marker id="flat-head" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="11" markerHeight="11" markerUnits="userSpaceOnUse" orient="auto">
            <path d="M0 0L10 5L0 10z" />
          </marker>
        </defs>
        @for (link of links(); track link.from + ' ' + link.to) {
          <path class="link" [class.lit]="touches(link)" [class.faded]="focus() !== null && !touches(link)" [attr.d]="link.path" [attr.stroke-width]="link.width" marker-end="url(#flat-head)">
            <title>{{ link.count }}: {{ link.title }}</title>
          </path>
        }
        @for (card of view.cards; track card.id) {
          <g class="card" [class.cluster]="card.kind === 'cluster'" [class.current]="card.id === current()" (click)="open(card)" (pointerenter)="hovered.set(card.id)" (pointerleave)="hovered.set(null)">
            <rect [attr.x]="card.x" [attr.y]="card.y" [attr.width]="card.width" [attr.height]="card.height" rx="6" />
            <text class="name" [attr.x]="card.x + pad" [attr.y]="card.y + 20">{{ card.kind === 'cluster' ? '▸ ' : '' }}{{ card.name }}</text>
            @for (line of card.lines; track $index) {
              <text [attr.x]="card.x + pad" [attr.y]="card.y + title_ + 6 + $index * lineHeight + 8">{{ line }}</text>
            }
          </g>
        }
      </svg>
    } @else {
      <p class="empty">Select a cluster to lay out what it holds.</p>
    }
  `,
  styles: `
    :host { position: absolute; inset: 0; z-index: 4; display: flex; flex-direction: column; background: #07070f; }
    header { display: flex; flex-wrap: wrap; align-items: center; gap: 0.35rem; padding: 0.4rem 0.6rem; font-size: 0.78rem; }
    header strong { max-width: 20rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .relations { display: flex; flex-wrap: wrap; gap: 2px; margin-inline: auto; }
    .relations button.on { background: #4f8cff55; border-color: #4f8cff; }
    small { opacity: 0.6; }
    svg { flex: 1; min-height: 0; width: 100%; cursor: grab; touch-action: none; user-select: none; }
    .card { cursor: pointer; }
    .card rect { fill: #16161f; stroke: #5c6274; }
    .card.cluster rect { fill: #1b2440; stroke: #4f8cff; }
    .card.current rect { stroke: #f4d03f; stroke-width: 3; }
    text { fill: #c3c9d8; font: 13px ui-monospace, monospace; }
    .name { fill: #fff; font-weight: 700; }
    .link { fill: none; stroke: #8a94a6; opacity: 0.6; }
    .link.lit { stroke: #f4d03f; opacity: 1; }
    .link.faded { opacity: 0.08; }
    marker path { fill: #c3c9d8; }
    .empty { margin-top: 30vh; text-align: center; }
  `,
})
export class FlatViewPanel {
  protected readonly actions = inject(ActionService);
  protected readonly selections = inject(SelectionService);
  protected readonly layout = inject(LayoutService);
  private readonly levels = inject(ClusterLevelsService);
  private readonly navigation = inject(ClusterNavigationService);
  private readonly store = inject(ClusterStoreService);
  private readonly physics = inject(PhysicsService);
  private readonly pipeline = inject(PipelineService);
  private readonly code = inject(CodeService);

  protected readonly relations = RELATIONS;
  protected readonly pad = CARD.pad;
  protected readonly title_ = CARD.title;
  protected readonly lineHeight = CARD.line;
  protected readonly relation = signal<Relation>('all');
  protected readonly hovered = signal<string | null>(null);
  /** The part of the drawing on screen; null for the whole of it. */
  protected readonly box = signal<Box | null>(null);
  private readonly svg = viewChild<ElementRef<SVGSVGElement>>('svg');
  protected grabbed: { x: number; y: number } | null = null;

  private readonly files = computed(() => {
    const graph = this.pipeline.scoped();
    return graph ? sourceFilesOf(graph, this.pipeline.hideTests() ? this.pipeline.testIds() : new Set()) : null;
  });

  /** The cluster laid out, and the element picked in it. */
  private readonly looked = computed(() => {
    const target = this.selections.current();
    if (target?.kind === 'cluster') return { holder: target.id, element: null, paths: this.levels.treePaths() };
    if (target?.kind !== 'node') return null;
    const paths = this.levels.treePaths();
    const holder = paths.find((path) => path.at(-1)!.id === target.id)?.at(-2)?.id;
    return holder === undefined ? null : { holder, element: target.id, paths };
  });

  protected readonly current = computed(() => this.looked()?.element ?? null);
  protected readonly focus = computed(() => this.hovered() ?? this.current());
  protected readonly title = computed(() => {
    const looked = this.looked();
    return looked ? this.nameOf(looked.holder) : '';
  });
  protected readonly moves = computed(() => {
    const target = this.selections.current();
    return target ? this.actions.actionsFor(target).filter((action) => OFFERED.test(action.id)) : [];
  });

  protected readonly view = computed(() => {
    const [looked, graph, files] = [this.looked(), this.pipeline.scoped(), this.files()];
    return looked && graph && files ? flatViewOf(graph, files, looked.paths, looked.holder, this.relation(), (id) => this.nameOf(id)) : null;
  });

  protected readonly links = computed(() => {
    const view = this.view();
    if (!view) return [];
    const at = new Map(view.cards.map((card) => [card.id, card] as const));
    return view.links.map((link) => {
      const [from, to] = [at.get(link.from)!, at.get(link.to)!];
      return { ...link, path: route(from, to), width: Math.min(6, 1 + Math.log2(link.count)), title: `${from.name} → ${to.name}` };
    });
  });

  private readonly whole = computed<Box>(() => {
    const view = this.view();
    return { x: -MARGIN, y: -MARGIN, width: (view?.width ?? 0) + 2 * MARGIN, height: (view?.height ?? 0) + 2 * MARGIN };
  });
  protected readonly viewBox = computed(() => {
    const { x, y, width, height } = this.box() ?? this.whole();
    return `${x} ${y} ${width} ${height}`;
  });

  constructor() {
    // another drawing is shown whole
    effect(() => {
      this.looked()?.holder;
      this.relation();
      this.box.set(null);
    });
  }

  protected touches(link: FlatLink): boolean {
    return link.from === this.focus() || link.to === this.focus();
  }

  /** A cluster is gone into, an element is picked, a file has its code opened. */
  protected open(card: FlatCard): void {
    if (card.kind === 'file') return this.code.openFile(this.files()!.stored(card.id));
    const holder = this.looked()!.holder;
    const target: ActionTarget = { kind: card.kind, id: card.id };
    this.selections.choose(target);
    if (card.kind === 'node') this.navigation.enter(card.id, holder);
  }

  /** Zooms on the point under the pointer, never further out than the whole drawing. */
  protected zoom(event: WheelEvent): void {
    event.preventDefault();
    const at = this.pointOf(event);
    const [box, whole] = [this.box() ?? this.whole(), this.whole()];
    const width = Math.min(whole.width, Math.max(whole.width * CLOSEST ** 2, box.width * (event.deltaY > 0 ? 1.2 : 1 / 1.2)));
    if (width === whole.width) return this.box.set(null);
    const scale = width / box.width;
    this.box.set({ x: at.x - (at.x - box.x) * scale, y: at.y - (at.y - box.y) * scale, width, height: box.height * scale });
  }

  protected grab(event: PointerEvent): void {
    this.grabbed = { x: event.clientX, y: event.clientY };
  }

  protected drag(event: PointerEvent): void {
    const matrix = this.svg()?.nativeElement.getScreenCTM();
    if (!this.grabbed || !matrix) return;
    const box = this.box() ?? this.whole();
    this.box.set({ ...box, x: box.x - (event.clientX - this.grabbed.x) / matrix.a, y: box.y - (event.clientY - this.grabbed.y) / matrix.d });
    this.grab(event);
  }

  private pointOf(event: MouseEvent): { x: number; y: number } {
    const matrix = this.svg()!.nativeElement.getScreenCTM()!;
    return new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
  }

  private nameOf(id: string): string {
    const cluster = this.store.clusters().find((entry) => entry.key === id);
    return cluster?.label ?? this.physics.solarClusters().find((sphere) => sphere.id === id)?.name ?? shortName(id);
  }
}

/** A curve from the edge of a card to the edge of another: downwards when it goes down, round the side otherwise. */
function route(from: FlatCard, to: FlatCard): string {
  const [a, b] = [from.x + from.width / 2, to.x + to.width / 2];
  if (to.y >= from.y + from.height) {
    const middle = (from.y + from.height + to.y) / 2;
    return `M${a} ${from.y + from.height}C${a} ${middle} ${b} ${middle} ${b} ${to.y}`;
  }
  if (from.y >= to.y + to.height) {
    const middle = (to.y + to.height + from.y) / 2;
    return `M${a} ${from.y}C${a} ${middle} ${b} ${middle} ${b} ${to.y + to.height}`;
  }
  // side by side: from one side to the facing one, bowing over the top
  const right = b > a;
  const [start, end] = [right ? from.x + from.width : from.x, right ? to.x : to.x + to.width];
  const over = Math.min(from.y, to.y) - CARD.gap / 2;
  return `M${start} ${from.y + CARD.title / 2}C${(start + end) / 2} ${over} ${(start + end) / 2} ${over} ${end} ${to.y + CARD.title / 2}`;
}
