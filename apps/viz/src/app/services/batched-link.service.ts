import { Injectable, inject } from '@angular/core';

import type { GraphLink } from '../graph/model/graph.model';
import { endpointId, linkId } from '../graph/model/graph.model';
import * as THREE from 'three';

import { BatchedLinks, type LinkEnds } from '../core/render/batched-links';
import type { CurveStyle, ScreenAxes } from '../core/render/link-span';
import { LinkMarkers, screenAxes } from '../core/render/link-markers';
import { LinkRouter } from '../core/render/link-router';
import { type Route } from '../core/render/link-routing';
import type { Door, Gather } from '../core/render/link-gather';
import type { Crossing, LayerBox } from '../core/render/link-exits';
import { ANNEX_LAYER, VAULT_LAYER_ATTRIBUTE } from '../graph/model/vault';
import type { GraphNode } from '../graph/model/graph-node';
import type { EndsAt } from '../core/render/cluster-ends';
import { GraphService } from '../graph/services/graph.service';

/** How far out of its box the door of a box stands, at most, in node radii. */
const DOOR_OUT = 4;

/** Draws the links of a big graph as thin lines, and the dots running along them, each in one call. */
@Injectable({ providedIn: 'root' })
export class BatchedLinkService {
  private readonly graphs = inject(GraphService);
  private links: BatchedLinks | null = null;
  /** The links singled out (those in error), drawn thicker over the others. */
  private heavy: BatchedLinks | null = null;
  private markers: LinkMarkers | null = null;
  private readonly router = new LinkRouter();
  private endsOf: EndsAt | null = null;
  /** What the links must also go round, besides the nodes: the frames of the clusters of a Data Vault. */
  private around: readonly GraphNode[] = [];
  /** Under each layer of a Data Vault, where its links to the tables of the annex gather (see `gatherUnder`). */
  private gatherLines: ReadonlyMap<string, { left: number; right: number; y: number }> | null = null;
  /** The boxes of the view (a Data Vault's layers, a data model's schemas): a link from one to another leaves it across its border (see `exitBoxes`). */
  private layers: ReadonlyMap<string, LayerBox> | null = null;
  private topOpen = false;
  /** The bend of each link, shared by its line, its dots and its markers. */
  private routes = new WeakMap<GraphLink, Route>();

  private routeOf(link: GraphLink): Route {
    let route = this.routes.get(link);
    if (!route) this.routes.set(link, (route = { bend: 0, target: 0, twist: 0, twistTarget: 0 }));
    return route;
  }

  /** Adds the lines to the scene and keeps them on the nodes; returns a function undoing it. */
  start(): () => void {
    const links = new BatchedLinks();
    this.links = links;
    const heavy = new BatchedLinks();
    this.heavy = heavy;
    const scene = this.graphs.graph.scene();
    const markers = new LinkMarkers();
    this.markers = markers;
    scene.add(links.object, heavy.object, markers.object);
    const camera = this.graphs.graph.camera();
    const renderer = this.graphs.graph.renderer();
    const scratch = new THREE.Matrix4();
    const axes: ScreenAxes = { right: new THREE.Vector3(), up: new THREE.Vector3() };
    const viewport = new THREE.Vector2();
    const router = this.router;
    // the cards face the camera: where a link meets them changes as the view turns
    let failed = false;
    let frame = requestAnimationFrame(function run(now) {
      // the next frame is asked for whatever happens in this one: a failure must not leave the links undrawn for good
      frame = requestAnimationFrame(run);
      try {
        renderer.getSize(viewport);
        router.update(screenAxes(camera, scratch, axes), now);
        links.update(axes, { width: viewport.x, height: viewport.y });
        heavy.update(axes, { width: viewport.x, height: viewport.y });
        markers.update(camera, viewport.y);
      } catch (error) {
        // told once, not at every frame
        if (!failed) console.error('drawing the links failed', error);
        failed = true;
      }
    });
    return () => {
      cancelAnimationFrame(frame);
      scene.remove(links.object, heavy.object, markers.object);
      links.dispose();
      heavy.dispose();
      markers.dispose();
      this.markers = null;
      this.links = null;
      this.heavy = null;
    };
  }

  /**
   * Draws `shown`, each in the colour `colorOf` gives it, `width` pixels wide, `curved` or straight; `unit` is the radius of a
   * node. Those `heavy` tells (the links in error) are drawn `heavyWidth` pixels wide, along the same routes.
   */
  show(
    shown: readonly GraphLink[],
    colorOf: (link: GraphLink) => string,
    style: { opacity: number; width: number; unit: number; curved?: boolean; heavyWidth?: number; curve?: CurveStyle; vault?: boolean; bundles?: boolean; flat?: boolean },
    heavy: (link: GraphLink) => boolean = () => false,
    flipOf: (link: GraphLink) => boolean = () => false,
  ): void {
    const ends: (LinkEnds & { route: Route; flip?: boolean })[] = [];
    const heavyEnds: (LinkEnds & { route: Route; flip?: boolean })[] = [];
    const entries = this.drawn(shown).map((entry) => {
      const color = colorOf(entry.link);
      // declared and inferred keys have different colours: they are different relations, like opposite ways
      return { ...entry, color, relation: `${entry.link.label}\u0000${entry.link.kind ?? ''}\u0000${color}`, boxes: this.boxesOf(entry.link) };
    });
    // the links from one box to a table in another, of one relation: two or more meet at the door of their box
    const fellows = new Map<string, number>();
    const fellowKey = ({ target, relation, boxes }: (typeof entries)[number]): string | null => (boxes ? `${target.id}\u0000${relation}\u0000${boxes[0]}` : null);
    for (const entry of entries) {
      const key = fellowKey(entry);
      if (key !== null) fellows.set(key, (fellows.get(key) ?? 0) + 1);
    }
    for (const entry of entries) {
      const { link, source, target, color, relation } = entry;
      const flip = flipOf(link);
      // in a vault the gradient follows the way the relation is read: bright where its disc sits, faint at the other end
      const reverse = style.vault === true && !flip;
      // a link from a box to another meets those of its box going to the same table at the door of its box; alone, it
      // goes by the borders of the boxes (see `exitPaths`)
      const key = fellowKey(entry);
      const gather = this.gatherOf(link, source, target, relation) ?? (key !== null && (fellows.get(key) ?? 0) >= 2 ? this.doorsOf(link, style.unit) : undefined);
      const crossing = gather ? undefined : this.crossingOf(link);
      // every other relation meets the links reaching its target when they come close
      const bundle = style.bundles === true && link.label === 'relation' && !crossing && !gather;
      const end = { source, target, color, route: this.routeOf(link), flip, relation, id: linkId(link), reverse, steep: style.vault === true, gather, bundle, crossing, box: entry.boxes ? undefined : this.insideOf(link) };
      const batch = heavy(link) ? heavyEnds : ends;
      batch.push(end);
    }
    this.links?.set(ends, style.opacity, style.width, style.unit, style.curved ?? false, style.curve);
    this.heavy?.set(heavyEnds, style.opacity, style.heavyWidth ?? style.width, style.unit, style.curved ?? false, style.curve);
    // curved, the links go round the cards in their way and apart from those joining the same tables; straight, they are
    // not routed (nor are those drawn on their own, straight)
    const curved = style.curved ?? false;
    const all = [...ends, ...heavyEnds];
    if (!curved) for (const route of all.map((end) => end.route)) {
      route.bend = route.target = route.twist = route.twistTarget = 0;
      route.shape = null;
      route.gathered = undefined;
    }
    this.router.set(curved ? all : [], curved ? [...this.graphs.nodes(), ...this.around] : [], style.unit, style.curve, style.flat ?? true);
  }

  /**
   * Sets, for each layer of a Data Vault, the line under it where its links to the tables of the annex gather: the
   * left and right of its box and the height of the line, in the scene. Null: no link gathers. Applies from the next drawing.
   */
  gatherUnder(lines: ReadonlyMap<string, { left: number; right: number; y: number }> | null): void {
    this.gatherLines = lines;
  }

  /**
   * Sets the boxes of the view (a Data Vault's layers, a data model's schemas), by box; null: no link goes by them.
   * `topOpen`: a link may leave or enter a box across its top. Applies from the next drawing.
   */
  exitBoxes(boxes: ReadonlyMap<string, LayerBox> | null, topOpen = false): void {
    this.layers = boxes && boxes.size >= 2 ? boxes : null;
    this.topOpen = topOpen;
  }

  /** The box both ends of a link stand in (a layer, a schema), which it keeps in; none for a link between two boxes. */
  private insideOf(link: GraphLink): LayerBox | undefined {
    const layers = this.layers;
    if (!layers) return undefined;
    const boxOf = (end: GraphLink['source']): string | null => this.graphs.findNode(endpointId(end))?.read<string>('block') ?? null;
    const [from, to] = [boxOf(link.source), boxOf(link.target)];
    return from !== null && from === to ? layers.get(from) : undefined;
  }

  /** How a link from a box of the view to another leaves the one and comes into the other; none for the others. */
  private crossingOf(link: GraphLink): Crossing | undefined {
    const layers = this.layers;
    if (!layers) return undefined;
    // the box the layout put each table in (see `PhysicsService`)
    const boxOf = (end: GraphLink['source']): string | null => this.graphs.findNode(endpointId(end))?.read<string>('block') ?? null;
    const [from, to] = [boxOf(link.source), boxOf(link.target)];
    if (from === null || to === null || from === to) return undefined;
    const [fromBox, toBox] = [layers.get(from), layers.get(to)];
    return fromBox && toBox ? { from: fromBox, to: toBox, layers: [...layers.values()], topOpen: this.topOpen } : undefined;
  }

  /**
   * How a link gathers: between a layer and a table of the annex under it, with the other links of that layer to that
   * table and of the same relation; none for the others.
   */
  private gatherOf(link: GraphLink, source: GraphNode, target: GraphNode, relation: string): Gather | undefined {
    const lines = this.gatherLines;
    if (!lines) return undefined;
    const layerOf = (end: GraphLink['source']): string | null => this.graphs.findNode(endpointId(end))?.read<string>(VAULT_LAYER_ATTRIBUTE) ?? null;
    const [from, to] = [layerOf(link.source), layerOf(link.target)];
    const below = from === ANNEX_LAYER ? 'source' : to === ANNEX_LAYER ? 'target' : null;
    const layer = below === 'source' ? to : below === 'target' ? from : null;
    const line = layer === null ? undefined : lines.get(layer);
    if (!below || !line) return undefined;
    const table = below === 'source' ? source : target;
    // just under the layer, across its width
    return { key: `${layer}\u0000${table.id}\u0000${relation}`, below, door: { at: line.y, sx: 0, sy: -1, low: line.left, high: line.right } };
  }

  /** The boxes a link goes from and to, when they are two boxes of the view; null otherwise. */
  private boxesOf(link: GraphLink): [string, string] | null {
    const layers = this.layers;
    if (!layers) return null;
    const boxOf = (end: GraphLink['source']): string | null => this.graphs.findNode(endpointId(end))?.read<string>('block') ?? null;
    const [from, to] = [boxOf(link.source), boxOf(link.target)];
    return from !== null && to !== null && from !== to && layers.has(from) && layers.has(to) ? [from, to] : null;
  }

  /**
   * How a link from a box to a table in another meets the others of its box going there: at the door of its box on the
   * side facing the other box, and into the other box by its door facing back. Never across the top of a box when the
   * tops are closed (the layers of a Data Vault, under their titles).
   */
  private doorsOf(link: GraphLink, unit: number): Gather | undefined {
    const boxes = this.boxesOf(link);
    if (!boxes) return undefined;
    const [from, to] = boxes.map((id) => this.layers!.get(id)!);
    const middle = (box: LayerBox) => ({ x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 });
    const [a, b] = [middle(from), middle(to)];
    const [dx, dy] = [b.x - a.x, b.y - a.y];
    // the side of a box facing the other, but its top when the tops are closed
    const facing = (dx: number, dy: number): { sx: number; sy: number } => {
      const side = Math.abs(dx) >= Math.abs(dy) ? { sx: Math.sign(dx) || 1, sy: 0 } : { sx: 0, sy: Math.sign(dy) || 1 };
      return side.sy > 0 && !this.topOpen ? { sx: Math.sign(dx) || 1, sy: 0 } : side;
    };
    const out = facing(dx, dy);
    const back = facing(-dx, -dy);
    // a little out of the box, never past the middle of the room between the two
    const room = (box: LayerBox, other: LayerBox, side: { sx: number; sy: number }): number => {
      const between = side.sx > 0 ? other.left - box.right : side.sx < 0 ? box.left - other.right : side.sy > 0 ? other.bottom - box.top : box.bottom - other.top;
      return between > 0 ? Math.min(DOOR_OUT * unit, between / 2) : DOOR_OUT * unit;
    };
    const door = (box: LayerBox, other: LayerBox, side: { sx: number; sy: number }): Door => {
      const out = room(box, other, side);
      return side.sy !== 0
        ? { at: side.sy > 0 ? box.top + out : box.bottom - out, sx: 0, sy: side.sy, low: box.left, high: box.right }
        : { at: side.sx > 0 ? box.right + out : box.left - out, sx: side.sx, sy: 0, low: box.bottom, high: box.top };
    };
    return { key: boxes[0], below: 'target', door: door(from, to, out), entry: door(to, from, back) };
  }

  /** Sets what the links must also go round, besides the nodes (the frames of a Data Vault's clusters). Applies from the next drawing. */
  routeAround(nodes: readonly GraphNode[]): void {
    this.around = nodes;
  }

  /** How near the pointer must be to a line, in pixels, to pick it. */
  private static readonly PICK_REACH = 6;

  /** The link drawn nearest the pointer (`ndc`, in the coordinates of the view), if one is near enough: its id (see `linkId`). */
  pickAt(ndc: { x: number; y: number }): string | null {
    const renderer = this.graphs.graph.renderer();
    const viewport = renderer.getSize(new THREE.Vector2());
    const camera = this.graphs.graph.camera();
    const found = [this.links, this.heavy].map((lines) => lines?.pick(ndc, camera, { width: viewport.x, height: viewport.y }, BatchedLinkService.PICK_REACH) ?? null);
    const best = found.reduce((nearest, hit) => (hit && (!nearest || hit.distance < nearest.distance) ? hit : nearest), null as { id: string; distance: number } | null);
    return best?.id ?? null;
  }

  /** Marks the start (a disc) and the end (an arrowhead) of `shown`, on the border of the nodes or cards they join. */
  mark(shown: readonly GraphLink[], colorOf: (link: GraphLink) => string, unit: number, opacity: number, curved = false, curve?: CurveStyle, flipOf: (link: GraphLink) => boolean = () => false): void {
    const marked = this.drawn(shown).map(({ link, source, target }) => ({ source, target, color: colorOf(link), route: this.routeOf(link), flip: flipOf(link) }));
    // keep the disc at the source, but no arrowhead at the target: the gradient carries the way the link runs
    this.markers?.set(marked, unit, opacity, curved, curve, false, true);
  }

  /** Sets where the links end when not at the nodes they join (the frame of a cluster, in a Data Vault); null: at those nodes. Applies from the next drawing. */
  endsAt(endsAt: EndsAt | null): void {
    this.endsOf = endsAt;
  }

  /** The links as they are drawn, between the nodes they join, or what stands for them (see `endsAt`). */
  private drawn(shown: readonly GraphLink[]): { link: GraphLink; source: GraphNode; target: GraphNode }[] {
    const drawn: { link: GraphLink; source: GraphNode; target: GraphNode }[] = [];
    const seen = new Map<string, number>();
    for (const link of shown) {
      const from = this.graphs.findNode(endpointId(link.source));
      const to = this.graphs.findNode(endpointId(link.target));
      if (!from || !to) continue;
      const ends = this.endsOf?.(from, to);
      const { source, target } = ends ?? { source: from, target: to };
      // several references between the same two clusters end on the same frames: they are one link on screen;
      // the reference carrying the most occurrences stands for them all
      if (ends && (ends.source !== from || ends.target !== to)) {
        const key = `${source.id}\u0000${target.id}\u0000${link.label}\u0000${link.kind ?? ''}`;
        const earlier = seen.get(key);
        if (earlier !== undefined) {
          if ((link.count ?? 1) > (drawn[earlier].link.count ?? 1)) drawn[earlier] = { link, source, target };
          continue;
        }
        seen.set(key, drawn.length);
      }
      drawn.push({ link, source, target });
    }
    return drawn;
  }

  clear(): void {
    this.router.set([], [], 1);
    this.links?.set([], 1);
    this.heavy?.set([], 1);
  }
}
