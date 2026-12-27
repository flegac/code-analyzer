import { ChangeDetectionStrategy, Component, computed, effect, inject, linkedSignal, signal, untracked } from '@angular/core';

import { type ArchArrow, type ArchBox, architectureOf, initiallyOpen, sourcesOf } from '../../core/architecture/architecture';
import { markedInterface, markedUsages, marksOf } from '../../core/architecture/explorer';
import { follow } from '../../core/architecture/follow';
import { interfaceOf } from '../../core/architecture/module-interface';
import { isWithin, sourceFilesOf } from '../../core/architecture/sources';
import { CodeService } from '../../services/code.service';
import { PipelineService } from '../../views/services/pipeline.service';
import { ViewsService } from '../../views/services/views.service';
import { ExplorerPanel } from './explorer-panel';

const MARGIN = 40;
/** A small drawing is not scaled up to fill the room: it is fitted as if it had at least this size. */
const LEAST_SEEN = { width: 900, height: 600 };

interface Drawn extends ArchArrow {
  path: string;
  width: number;
}

/** Where the line from the middle of `box` towards (`x`, `y`) leaves it. */
function border(box: ArchBox, x: number, y: number): { x: number; y: number } {
  const [cx, cy] = [box.x + box.width / 2, box.y + box.height / 2];
  const [dx, dy] = [x - cx, y - cy];
  const scale = Math.min(1, box.width / 2 / Math.abs(dx || 1e-9), box.height / 2 / Math.abs(dy || 1e-9));
  return { x: cx + dx * scale, y: cy + dy * scale };
}

/** How far to its right an arrow bends: a little, so that opposite ways stand apart; round a box standing across it. */
function bendOf(start: { x: number; y: number }, end: { x: number; y: number }, others: readonly ArchBox[]): number {
  const length = Math.hypot(end.x - start.x, end.y - start.y) || 1;
  for (const box of others) {
    const across = [0.25, 0.4, 0.5, 0.6, 0.75].some((t) => {
      const [x, y] = [start.x + t * (end.x - start.x), start.y + t * (end.y - start.y)];
      return x > box.x && x < box.x + box.width && y > box.y && y < box.y + box.height;
    });
    // the middle of the curve is half as far out as its control point
    if (across) return (box.width + 60) / length;
  }
  return 0.08;
}

/**
 * The architecture of the code in a plane: a box per folder, the ones that import above what they import, one arrow per
 * pair of boxes. A click opens or closes a folder, or lists the imports an arrow stands for.
 */
@Component({
  selector: 'cv-architecture',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ExplorerPanel],
  template: `
    <cv-explorer [graph]="pipeline.scoped()" [sources]="files()" [followed]="followed()" [module]="module()" [reading]="reading()" [(neighbour)]="neighbour" />
    <div class="map">
    <svg [attr.viewBox]="viewBox()" (wheel)="zoom($event)" (pointerdown)="startPan($event)" (pointermove)="pan($event)" (pointerup)="endPan()" (pointerleave)="endPan()">
      <defs>
        <marker id="arch-head" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="12" markerHeight="12" markerUnits="userSpaceOnUse" orient="auto">
          <path d="M0 0 10 5 0 10z" fill="context-stroke" />
        </marker>
      </defs>
      @for (box of layout().boxes; track box.id) {
        @let mark = marks().get(box.id);
        <g class="box" [class.open]="box.open" [class.folder]="box.folder" [class.center]="mark?.center" [class.before]="mark?.before" [class.after]="mark?.after" [class.dimmed]="marking() && !box.open && !mark" (click)="toggle(box)" (pointerenter)="hovered.set(box.id)" (pointerleave)="hovered.set(null)">
          <rect [attr.x]="box.x" [attr.y]="box.y" [attr.width]="box.width" [attr.height]="box.height" rx="8" />
          <text [attr.x]="box.x + box.width / 2" [attr.y]="box.y + (box.open ? 24 : box.height / 2 + 5)">
            {{ box.name }}@if (box.folder) { <tspan class="count"> {{ box.count }}</tspan> }
          </text>
          @if (mark?.before) {
            <text class="tally before" [attr.x]="box.x + 8" [attr.y]="box.y + box.height - 6">{{ mark!.before }}</text>
          }
          @if (mark?.after) {
            <text class="tally after" [attr.x]="box.x + box.width - 8" [attr.y]="box.y + box.height - 6">{{ mark!.after }}</text>
          }
        </g>
      }
      @for (arrow of arrows(); track arrow.from + ' ' + arrow.to) {
        <path class="arrow" [class.cycle]="arrow.cycle" [class.faded]="faded(arrow)" [class.lit]="lit(arrow)" [attr.d]="arrow.path" [attr.stroke-width]="arrow.width" marker-end="url(#arch-head)" (click)="picked.set(arrow)">
          <title>{{ arrow.imports.length }} imports: {{ arrow.from }} → {{ arrow.to }}</title>
        </path>
      }
    </svg>
    <div class="tools">
      <button type="button" class="panel" title="Close every folder: back to the top level" (click)="collapse()">Collapse all</button>
      <button type="button" class="panel" title="Show the whole drawing" (click)="fit()">Fit</button>
    </div>
    @if (layout().boxes.length === 0) {
      <p class="empty">No source file to show.</p>
    }
    @if (picked(); as arrow) {
      <aside class="panel">
        <header>
          <strong>{{ arrow.from }} → {{ arrow.to }}</strong>
          <button type="button" title="Close" (click)="picked.set(null)">×</button>
        </header>
        <ul>
          @for (pair of arrow.imports; track pair[0] + ' ' + pair[1]) {
            <li><button type="button" title="Open the importing file" (click)="openFile(pair[0])">{{ short(pair[0], arrow.from) }} → {{ short(pair[1], arrow.to) }}</button></li>
          }
        </ul>
      </aside>
    }
    </div>
  `,
  styles: [
    `
      :host { position: absolute; inset: 0; z-index: 3; display: flex; background: #07070f; }
      .map { position: relative; flex: 1; min-width: 0; }
      svg { width: 100%; height: 100%; cursor: grab; touch-action: none; user-select: none; }
      .box { cursor: default; }
      .box.folder { cursor: pointer; }
      .box rect { fill: #1b2440; stroke: #4f8cff; }
      .box:not(.folder) rect { fill: #16161f; stroke: #5c6274; }
      .box.open rect { fill: #4f8cff0d; stroke-dasharray: 6 4; }
      text { fill: #e8ebf4; font: 600 15px system-ui, sans-serif; text-anchor: middle; }
      .box.before rect { stroke: #ffa94d; stroke-width: 3; }
      .box.after rect { stroke: #51cf66; stroke-width: 3; }
      .box.before.after rect { stroke: #ffa94d; stroke-dasharray: 10 5; }
      .box.center rect { stroke: #f4d03f; stroke-width: 4; fill: #f4d03f22; stroke-dasharray: none; }
      .box.dimmed { opacity: 0.35; }
      .tally { font-size: 12px; }
      .tally.before { fill: #ffa94d; text-anchor: start; }
      .tally.after { fill: #51cf66; text-anchor: end; }
      .count { fill: #8a94a6; font-weight: 400; }
      .arrow { fill: none; stroke: #8a94a6; opacity: 0.7; cursor: pointer; }
      .arrow.cycle { stroke: #ff6b6b; }
      .arrow.lit { stroke: #f4d03f; opacity: 1; }
      .arrow.cycle.lit { stroke: #ff6b6b; }
      .arrow.faded { opacity: 0.08; }
      .tools { position: absolute; left: 0.75rem; bottom: 0.75rem; display: flex; gap: 0.5rem; }
      .tools button { cursor: pointer; }
      .empty { position: absolute; top: 40%; width: 100%; text-align: center; }
      aside { position: absolute; top: 0.75rem; right: 0.75rem; max-width: 32rem; max-height: 70%; overflow: auto; padding: 0.5rem 0.75rem; font-size: 0.78rem; }
      aside header { display: flex; justify-content: space-between; gap: 1rem; }
      li button { border: 0; background: none; padding: 0; color: inherit; font: inherit; text-align: left; cursor: pointer; }
      li button:hover { text-decoration: underline; }
      ul { margin: 0.4rem 0 0; padding-left: 1rem; }
    `,
  ],
})
export class ArchitectureView {
  protected readonly pipeline = inject(PipelineService);
  private readonly views = inject(ViewsService);
  private readonly code = inject(CodeService);

  protected readonly files = computed(() => {
    const graph = this.pipeline.scoped();
    return graph ? sourceFilesOf(graph, this.pipeline.hideTests() ? this.pipeline.testIds() : new Set()) : null;
  });
  protected readonly followed = computed(() => {
    const [graph, files, id] = [this.pipeline.scoped(), this.files(), this.views.element()];
    return graph && files && id !== null ? follow(graph, files, id, this.views.depth()) : null;
  });
  private readonly sources = computed(() => {
    const graph = this.pipeline.scoped();
    return graph ? sourcesOf(graph, this.pipeline.hideTests() ? this.pipeline.testIds() : new Set()) : { files: [], imports: [] };
  });
  private readonly opened = computed<ReadonlySet<string>>(() => this.views.opened()?.boxes ?? new Set());
  protected readonly layout = computed(() => architectureOf(this.sources(), this.opened()));
  /** The folder whose interface is shown: an element picked takes its place until it is closed. */
  protected readonly module = computed(() => {
    const [files, asked] = [this.files(), this.views.module()];
    return files && asked !== null && files.files.some((file) => isWithin(file, asked)) ? asked : null;
  });
  protected readonly reading = computed(() => {
    const [graph, files, module] = [this.pipeline.scoped(), this.files(), this.module()];
    return graph && files && module !== null ? interfaceOf(graph, files, module) : null;
  });
  protected readonly neighbour = linkedSignal<string | null, string | null>({ source: this.module, computation: () => null });
  private readonly marked = computed(() => {
    const [followed, module, reading, files] = [this.followed(), this.module(), this.reading(), this.files()];
    if (followed) return markedUsages(followed);
    return module !== null && reading && files ? markedInterface(files.files, module, reading, this.neighbour()) : null;
  });
  protected readonly marking = computed(() => this.marked() !== null);
  protected readonly marks = computed(() => {
    const marked = this.marked();
    return marked ? marksOf(this.layout().boxes, marked) : new Map<string, never>();
  });
  protected readonly hovered = signal<string | null>(null);
  protected readonly picked = signal<ArchArrow | null>(null);
  /** What the drawing is scaled and moved by, over fitting it whole. */
  private readonly scale = signal(1);
  private readonly shift = signal({ x: 0, y: 0 });
  private dragged: { x: number; y: number } | null = null;

  protected readonly viewBox = computed(() => {
    const { width, height } = this.layout();
    const [w, h] = [Math.max(LEAST_SEEN.width, width + 2 * MARGIN) * this.scale(), Math.max(LEAST_SEEN.height, height + 2 * MARGIN) * this.scale()];
    return `${width / 2 - w / 2 + this.shift().x} ${height / 2 - h / 2 + this.shift().y} ${w} ${h}`;
  });

  protected readonly arrows = computed((): Drawn[] => {
    const { boxes, arrows } = this.layout();
    const at = new Map(boxes.map((box) => [box.id, box] as const));
    return arrows.map((arrow) => {
      const [from, to] = [at.get(arrow.from)!, at.get(arrow.to)!];
      const start = border(from, to.x + to.width / 2, to.y + to.height / 2);
      const end = border(to, from.x + from.width / 2, from.y + from.height / 2);
      const out = bendOf(start, end, boxes.filter((box) => !box.open && box !== from && box !== to));
      const bend = { x: (start.x + end.x) / 2 - (end.y - start.y) * out, y: (start.y + end.y) / 2 + (end.x - start.x) * out };
      return { ...arrow, path: `M${start.x} ${start.y} Q${bend.x} ${bend.y} ${end.x} ${end.y}`, width: 1.2 + Math.log2(arrow.imports.length) };
    });
  });

  constructor() {
    // other files (another code base, or its tests shown or not): from the start again
    effect(() => {
      const { files } = this.sources();
      untracked(() => {
        const key = files.join('\n');
        this.picked.set(null);
        this.fit();
        if (this.views.opened()?.files === key) return;
        const boxes = initiallyOpen(files);
        this.views.opened.set({ files: key, boxes, rows: new Set(boxes) });
      });
    });
  }

  protected openFile(file: string): void {
    this.code.openFile(this.files()!.stored(file));
  }

  protected toggle(box: ArchBox): void {
    if (!box.folder) return;
    const open = new Set(this.opened());
    if (!open.delete(box.id)) open.add(box.id);
    this.setOpened(open);
    this.hovered.set(null);
    this.picked.set(null);
  }

  protected collapse(): void {
    this.setOpened(new Set());
    this.picked.set(null);
    this.fit();
  }

  private setOpened(boxes: ReadonlySet<string>): void {
    this.views.opened.update((opened) => opened && { ...opened, boxes });
  }

  private touches(arrow: ArchArrow, id: string): boolean {
    return [arrow.from, arrow.to].some((end) => end === id || end.startsWith(`${id}/`));
  }

  protected lit(arrow: ArchArrow): boolean {
    const id = this.hovered();
    return id !== null && this.touches(arrow, id);
  }

  protected faded(arrow: ArchArrow): boolean {
    const id = this.hovered();
    return id !== null && !this.touches(arrow, id);
  }

  protected short(file: string, box: string): string {
    return file === box ? file.slice(file.lastIndexOf('/') + 1) : file.slice(box.length + 1);
  }

  protected fit(): void {
    this.scale.set(1);
    this.shift.set({ x: 0, y: 0 });
  }

  protected zoom(event: WheelEvent): void {
    event.preventDefault();
    this.scale.update((scale) => Math.min(3, Math.max(0.1, scale * (event.deltaY > 0 ? 1.15 : 1 / 1.15))));
  }

  protected startPan(event: PointerEvent): void {
    this.dragged = { x: event.clientX, y: event.clientY };
  }

  protected pan(event: PointerEvent): void {
    const matrix = (event.currentTarget as SVGSVGElement).getScreenCTM();
    if (!this.dragged || !matrix) return;
    const [x, y] = [(event.clientX - this.dragged.x) / matrix.a, (event.clientY - this.dragged.y) / matrix.d];
    this.shift.update((shift) => ({ x: shift.x - x, y: shift.y - y }));
    this.dragged = { x: event.clientX, y: event.clientY };
  }

  protected endPan(): void {
    this.dragged = null;
  }
}
