import { Injectable, inject } from '@angular/core';
import * as THREE from 'three';

import { type Group, type Plane, type Round, type Vec, carried, fisheye, heldBy } from '../operations/fisheye';
import { reachOf, settleCards } from '../operations/settle-cards';
import type { GraphNode } from '../../../graph/model/graph-node';
import { endpointId } from '../../../graph/model/graph.model';
import { CameraService } from '../../../scene/services/camera.service';
import { GraphService } from '../../../graph/services/graph.service';
import { PhysicsService } from '../../placement/services/physics.service';
import { VisualService } from '../../../views/services/visual.service';

/** The time a change of the cluster looked at takes. */
const MOVE_MS = 450;
const FRAME_PADDING = 1.05;

type Place = Vec & { zoom: number };
export interface Sphere extends Round {
  id: string;
  parent: string | null;
}

export interface Look {
  current: string;
  holder: string;
  /** The rank of each element among what the holder holds: asked for only when the arrangement is made. */
  ranks: () => ReadonlyMap<string, number>;
}

/**
 * Shows the cluster looked at as big as it can be inside the one that holds it: the nodes of the holder are moved and
 * scaled for the display only, their places of the layout being kept and given back.
 */
@Injectable({ providedIn: 'root' })
export class ClusterFisheyeService {
  private readonly graphs = inject(GraphService);
  private readonly physics = inject(PhysicsService);
  private readonly camera = inject(CameraService);

  /** The places of the layout, while nodes are away from them. */
  private base: { places: Map<string, Vec>; spheres: readonly Sphere[]; solar: unknown; nodes: unknown } | null = null;
  private move: { from: Map<string, Place>; to: Map<string, Place>; since: number } | null = null;
  private key = '';
  private holder: Sphere | null = null;
  private readonly visual = inject(VisualService);
  private readonly planes = new Map<string, Plane>();

  /** Whether nodes are away from where the layout put them. */
  get active(): boolean {
    return this.base !== null;
  }

  /** The sphere of the layout everything looked at is arranged in, to be drawn as it was. */
  get pinned(): Sphere | null {
    return this.holder;
  }

  /** Brings the holder back in view. */
  frame(): void {
    if (this.holder) this.camera.fitSphere(this.holder.center, this.holder.radius * FRAME_PADDING);
  }

  /**
   * Called at every frame: `look` is the sphere looked at and the one holding it (null for none), `spheres` the drawn
   * ones. True while nodes move.
   */
  update(look: Look | null, spheres: readonly Sphere[], now: number): boolean {
    const nodes = this.graphs.nodes();
    const solar = this.physics.solarClusters();
    // another layout: the places it gives are the ones to keep
    if (this.base && (this.base.solar !== solar || this.base.nodes !== nodes)) this.forget(nodes);
    const wanted = look ? `${look.holder}\u0000${look.current}` : '';
    if (wanted !== this.key) this.aim(look, wanted, nodes, spheres, solar, now);
    if (!this.move) return false;
    const { from, to, since } = this.move;
    const passed = Math.min(1, (now - since) / MOVE_MS);
    const share = passed * passed * (3 - 2 * passed);
    for (const node of nodes) {
      const [a, b] = [from.get(node.id), to.get(node.id)];
      if (!a || !b) continue;
      const mix = (one: number, other: number): number => one + (other - one) * share;
      this.put(node, { x: mix(a.x, b.x), y: mix(a.y, b.y), z: mix(a.z, b.z), zoom: mix(a.zoom, b.zoom) });
    }
    if (passed >= 1) {
      this.move = null;
      if (this.key === '') this.base = null;
    }
    // the engine is stopped: one more step of it redraws the nodes and the links where they are now
    this.graphs.graph.d3ReheatSimulation();
    this.graphs.moved();
    return true;
  }

  private aim(look: Look | null, wanted: string, nodes: readonly GraphNode[], spheres: readonly Sphere[], solar: unknown, now: number): void {
    this.key = wanted;
    this.holder = null;
    if (!this.base) {
      if (!look) return;
      this.base = { places: new Map(nodes.map((node) => [node.id, { x: node.x, y: node.y, z: node.z }] as const)), spheres: [...spheres], solar, nodes };
    }
    const to = new Map<string, Place>([...this.base.places].map(([id, at]) => [id, { ...at, zoom: 1 }] as const));
    // the sphere holding the one looked at is the nearest of those of that id
    const at = look && this.base.spheres.find((sphere) => sphere.id === look.current)?.center;
    const gap = (sphere: Sphere): number => (at ? Math.hypot(sphere.center.x - at.x, sphere.center.y - at.y, sphere.center.z - at.z) : 0);
    const holder = look && this.base.spheres.filter((sphere) => sphere.id === look.holder).sort((a, b) => gap(a) - gap(b))[0];
    if (look && holder) {
      this.holder = holder;
      this.arrange(look, holder, nodes, to);
      this.frame();
    }
    const from = new Map(nodes.map((node) => [node.id, { x: node.x, y: node.y, z: node.z, zoom: node.read<number>('zoom') ?? 1 }] as const));
    this.move = { from, to, since: now };
  }

  /** Writes in `to` the places of the nodes of the holder. */
  private arrange(look: Look, holder: Sphere, nodes: readonly GraphNode[], to: Map<string, Place>): void {
    const { places, spheres } = this.base!;
    const parents = new Map(this.physics.solarClusters().map((sphere) => [sphere.id, sphere.parent] as const));
    const levels = new Set(spheres.map((sphere) => sphere.id));
    const chain = (node: GraphNode): string[] => {
      const ids: string[] = [];
      for (let id = this.physics.systemOf(node)?.id ?? null; id !== null; id = parents.get(id) ?? null) ids.push(id);
      // the spheres passed through are not levels
      return ids.filter((one) => levels.has(one));
    };
    const inside = heldBy(nodes, chain, (node) => node.read<string>('project'), look.current, holder.id);
    const ranks = look.ranks();
    const groups: Group[] = [...inside].flatMap(([id, held]) => {
      const rank = Math.min(...held.map((node) => ranks.get(node.id) ?? Number.MAX_SAFE_INTEGER));
      const sphere = id === '' ? around(held.flatMap((node) => places.get(node.id) ?? []), holder.radius) : spheres.find((one) => one.id === id);
      return sphere ? [{ id, center: sphere.center, radius: sphere.radius, rank }] : [];
    });
    let plane = this.planes.get(holder.id);
    if (!plane) {
      const matrix = this.graphs.graph.camera().matrixWorld;
      plane = { right: new THREE.Vector3().setFromMatrixColumn(matrix, 0), up: new THREE.Vector3().setFromMatrixColumn(matrix, 1) };
      this.planes.set(holder.id, plane);
    }
    const found = fisheye(holder, groups, look.current, plane);
    // a cluster holding no cluster is shown with its cards close to each other, hence bigger
    const leaf = !spheres.some((sphere) => sphere.parent === (look.current || look.holder));
    for (const group of groups) {
      const target = found.get(group.id)!;
      if (leaf && group.id === look.current) {
        // alone in its holder (elements walked to), it has all the room of that one
        const alone = look.current === '';
        this.close(alone ? holder : group, alone ? holder : target, inside.get(group.id)!, to);
        continue;
      }
      for (const node of inside.get(group.id)!) {
        const at = places.get(node.id);
        if (at) to.set(node.id, carried(at, group, target));
      }
    }
  }

  /** Puts the cards of a cluster, `from` in the layout, in the room `to`, where the forces between them leave them. */
  private close(from: Round, room: Round, held: readonly GraphNode[], to: Map<string, Place>): void {
    const { places } = this.base!;
    const unit = this.visual.expectedRadius();
    const matrix = this.graphs.graph.camera().matrixWorld;
    const [right, up, front] = [0, 1, 2].map((column) => new THREE.Vector3().setFromMatrixColumn(matrix, column));
    const nodes = held.filter((node) => places.has(node.id));
    const offsets = nodes.map((node) => new THREE.Vector3().copy(places.get(node.id)!).sub(from.center));
    const cards = nodes.map((node, index) => {
      const [width, height] = [node.read<number>('cardWidth'), node.read<number>('cardHeight')];
      const size = width !== null && height !== null ? { width: width * unit, height: height * unit } : { width: 2 * unit, height: 2 * unit };
      return { x: offsets[index].dot(right), y: offsets[index].dot(up), ...size };
    });
    const index = new Map(nodes.map((node, i) => [node.id, i]));
    const uses = this.graphs.links().flatMap((link): [number, number][] => {
      const [a, b] = [index.get(endpointId(link.source)), index.get(endpointId(link.target))];
      return link.label === 'relation' && a !== undefined && b !== undefined && a !== b ? [[a, b]] : [];
    });
    const at = settleCards(cards, uses, this.physics.config().constraints.nodeSpacing);
    const before = reachOf(cards, cards);
    const reach = Math.max(reachOf(cards, at), 1e-9);
    // flatter in the same measure: the room is that of what the screen shows
    const depth = offsets.map((offset) => offset.dot(front) * (before > 0 ? reach / before : 1) * 0.1);
    const zoom = room.radius / reach;
    nodes.forEach((node, index) => {
      const point = new THREE.Vector3()
        .copy(room.center)
        .addScaledVector(right, at[index].x * zoom)
        .addScaledVector(up, at[index].y * zoom)
        .addScaledVector(front, depth[index] * zoom);
      to.set(node.id, { x: point.x, y: point.y, z: point.z, zoom });
    });
  }

  private put(node: GraphNode, { x, y, z, zoom }: Place): void {
    Object.assign(node, { x, y, z });
    node.write('zoom', zoom);
    node.meshes?.setZoom?.(zoom);
  }

  private forget(nodes: readonly GraphNode[]): void {
    for (const node of nodes) {
      node.write('zoom', 1);
      node.meshes?.setZoom?.(1);
    }
    this.base = null;
    this.move = null;
    this.holder = null;
    this.key = '';
    this.planes.clear();
  }
}

/** The sphere of the own nodes of a holder, which the layout draws none for. */
function around(points: readonly Vec[], holderRadius: number): Round | null {
  if (points.length === 0) return null;
  const sum = points.reduce((total, point) => ({ x: total.x + point.x, y: total.y + point.y, z: total.z + point.z }), { x: 0, y: 0, z: 0 });
  const center = { x: sum.x / points.length, y: sum.y / points.length, z: sum.z / points.length };
  const radius = Math.max(holderRadius * 0.05, ...points.map((point) => Math.hypot(point.x - center.x, point.y - center.y, point.z - center.z)));
  return { center, radius };
}
