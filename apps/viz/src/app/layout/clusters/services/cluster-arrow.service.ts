import { Injectable, inject, signal } from '@angular/core';
import * as THREE from 'three';

import type { ClusterBounds } from '../operations/cluster-bounds';
import { SUBSTANTIAL, type ClusterLink, clusterLinks, showsDetail, substantialLinks } from '../operations/cluster-links';
import { holdEachOtherBy } from '../operations/enclosure';
import { linksOfCluster } from '../operations/level-links';
import { type ScopedLink, nestedClusterLinks } from '../operations/nested-links';
import { isUtilities } from '../../../views/operations/blocks/utilities';
import type { ProjectBlock } from '../operations/project-block';
import { endpointId, type GraphLink } from '../../../graph/model/graph.model';
import type { SolarCluster } from '../spheres/solar-system';
import type { Ball } from '../../../scene/clusters/cluster-link-meshes';
import { GraphService } from '../../../graph/services/graph.service';
import { PipelineService } from '../../../views/services/pipeline.service';
import { PhysicsService } from '../../placement/services/physics.service';
import { VisualService } from '../../../views/services/visual.service';

/** The arrows between the sub-clusters of a cluster appear once that cluster is this big on the screen (its radius, in pixels). */
const NESTED_MIN_PX = 150;
/** More arrows than this inside the clusters would only saturate the picture: the strongest are kept. */
const MAX_NESTED_ARROWS = 160;

/** What the arrows between clusters are worked out from: the clusters being drawn and what is picked among them. */
export interface ClusterView {
  /** Which cluster each node is in. */
  membership: ReadonlyMap<string, string>;
  /** Changes when the membership does. */
  signature: string;
  byKey: ReadonlyMap<string, ClusterBounds>;
  /** The sub-project of every node that has one. */
  nodeProject: ReadonlyMap<string, string>;
  checked: ReadonlySet<string>;
  selected: string | null;
}

/** The links between two clusters one of which is a folder of the other keep the plain colour: neither way is the wrong one. */
export function plainWhenHolding<T extends ClusterLink>(links: readonly T[], holding: (a: string, b: string) => boolean): T[] {
  return links.map((link) => (holding(link.from, link.to) ? { ...link, plain: true } : link));
}

/** Sums the uses between clusters, sub-clusters and project blocks into the arrows that join them; each result is kept until its inputs change. */
@Injectable({ providedIn: 'root' })
export class ClusterArrowService {
  private readonly graphs = inject(GraphService);
  private readonly physics = inject(PhysicsService);
  private readonly visual = inject(VisualService);
  private readonly pipeline = inject(PipelineService);

  /** The links the view draws: those of the kinds hidden are not summed into arrows either. Same array while nothing changes. */
  private linksDrawn(): readonly GraphLink[] {
    const links = this.graphs.links();
    const hidden = this.pipeline.hiddenEdgeKinds();
    if (this.drawn?.links === links && this.drawn.hidden === hidden) return this.drawn.kept;
    const kept = hidden.size === 0 ? links : links.filter((link) => !hidden.has(link.kind ?? ''));
    this.drawn = { links, hidden, kept };
    return kept;
  }

  /** The fewest and the most uses of the arrows between clusters now drawn: what their thickness goes from and to. */
  readonly range = signal<{ min: number; max: number } | null>(null);

  private drawn: { links: readonly GraphLink[]; hidden: ReadonlySet<string>; kept: readonly GraphLink[] } | null = null;
  private nestedFor: { solar: unknown; links: unknown; nodes: unknown; share: number; links2: readonly ScopedLink[]; balls: ReadonlyMap<string, Ball> } | null = null;
  private projectPairs: { links: readonly GraphLink[]; nodes: ReadonlyMap<string, string>; share: number; pairs: readonly ClusterLink[] } | null = null;
  private ballsFor: { blocks: readonly ProjectBlock[]; balls: ReadonlyMap<string, Ball> } | null = null;
  private pairs: readonly ClusterLink[] = [];
  private pairsFor: { signature: string; links: unknown; checked: ReadonlySet<string>; selected: string | null; share: number; utilities: boolean } | null = null;

  /**
   * The arrows between the sub-clusters of every cluster, at every level of the hierarchy, and the spheres they join;
   * worked out again only when the clusters, the nodes or the links change.
   */
  nested(): { links: readonly ScopedLink[]; balls: ReadonlyMap<string, Ball> } {
    const solar = this.physics.solarClusters();
    const links = this.linksDrawn();
    const nodes = this.graphs.nodes();
    const share = this.visual.config().links.betweenMinShare;
    const known = this.nestedFor;
    if (known && known.solar === solar && known.links === links && known.nodes === nodes && known.share === share) return { links: known.links2, balls: known.balls };

    const parentOf = new Map(solar.map((cluster) => [cluster.id, cluster.parent] as const));
    const clusterOf = new Map<string, string>();
    for (const node of nodes) {
      const id = this.physics.systemOf(node)?.id;
      if (id != null && parentOf.has(id)) clusterOf.set(node.id, id);
    }
    const usage = links.filter((link) => link.label === 'relation').map((link) => ({ source: endpointId(link.source), target: endpointId(link.target), weight: link.count ?? 1 }));
    const found = nestedClusterLinks(usage, clusterOf, parentOf, { ...SUBSTANTIAL, minShare: share });
    const balls = new Map<string, Ball>(solar.map((cluster) => [cluster.id, { center: cluster.center, radius: cluster.radius }] as const));
    this.nestedFor = { solar, links, nodes, share, links2: found, balls };
    return { links: found, balls };
  }

  private holdFor: { solar: readonly SolarCluster[]; holding: (a: string, b: string) => boolean } | null = null;

  /** Whether one of two clusters of the layout is a folder of the other. */
  nestedHold(): (a: string, b: string) => boolean {
    const solar = this.physics.solarClusters();
    if (this.holdFor?.solar !== solar) {
      const names = new Map(solar.flatMap((cluster) => (cluster.key === undefined ? [] : [[cluster.id, cluster.key] as const])));
      this.holdFor = { solar, holding: holdEachOtherBy(names) };
    }
    return this.holdFor.holding;
  }

  /** The arrows inside the clusters big enough on the screen to tell their parts apart, but not the ones the clusters at the level looked at already have. */
  visible(links: readonly ScopedLink[], balls: ReadonlyMap<string, Ball>, camera: THREE.PerspectiveCamera, height: number, drawn: ReadonlyMap<string, unknown>): ScopedLink[] {
    if (links.length === 0) return [];
    const viewHeight = 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const eye = camera.getWorldPosition(new THREE.Vector3());
    const centre = new THREE.Vector3();
    const big = new Map<string, boolean>();
    const isBig = (scope: string): boolean => {
      const known = big.get(scope);
      if (known !== undefined) return known;
      const ball = balls.get(scope);
      centre.set(ball?.center.x ?? 0, ball?.center.y ?? 0, ball?.center.z ?? 0);
      const pixels = ball ? (ball.radius * height) / (Math.max(eye.distanceTo(centre), 1e-6) * viewHeight) : 0;
      big.set(scope, pixels >= NESTED_MIN_PX);
      return pixels >= NESTED_MIN_PX;
    };
    return links
      .filter((link) => !(drawn.has(link.from) && drawn.has(link.to)) && isBig(link.scope))
      .sort((a, b) => b.forward + b.backward - (a.forward + a.backward))
      .slice(0, MAX_NESTED_ARROWS);
  }

  private ofFor: { id: string; signature: unknown; links: unknown; pairs: readonly ClusterLink[] } | null = null;

  /** Every relation of a cluster below the first level; `chains` is asked for only when something changed. */
  of(id: string, signature: unknown, chains: () => ReadonlyMap<string, readonly string[]>): readonly ClusterLink[] {
    const links = this.linksDrawn();
    const known = this.ofFor;
    if (known && known.id === id && known.signature === signature && known.links === links) return known.pairs;
    const usage = links.filter((link) => link.label === 'relation').map((link) => ({ source: endpointId(link.source), target: endpointId(link.target), weight: link.count ?? 1 }));
    const utilities = this.visual.config().links.utilityArrows;
    const pairs = linksOfCluster(usage, chains(), id).filter((pair) => utilities || isUtilities(id) || !(isUtilities(pair.from) || isUtilities(pair.to)));
    this.ofFor = { id, signature, links, pairs };
    return pairs;
  }

  private allFor: { signature: string; links: unknown; pairs: readonly ClusterLink[] } | null = null;

  /** Every link between two clusters, the weak ones too: what the cluster looked at exchanges. */
  all(view: ClusterView): readonly ClusterLink[] {
    const links = this.linksDrawn();
    const known = this.allFor;
    if (known && known.signature === view.signature && known.links === links) return known.pairs;
    const usage = links.filter((link) => link.label === 'relation').map((link) => ({ source: endpointId(link.source), target: endpointId(link.target), weight: link.count ?? 1 }));
    const pairs = clusterLinks(usage, view.membership, Infinity);
    this.allFor = { signature: view.signature, links, pairs };
    return pairs;
  }

  /** The links between clusters, summed per pair; worked out again only when the clusters or the links change. */
  between(view: ClusterView): readonly ClusterLink[] {
    const links = this.linksDrawn();
    const { checked, selected } = view;
    const share = this.visual.config().links.betweenMinShare;
    const utilities = this.visual.config().links.utilityArrows;
    const known = this.pairsFor;
    if (known && known.signature === view.signature && known.links === links && known.checked === checked && known.selected === selected && known.share === share && known.utilities === utilities) return this.pairs;

    const usage = links.filter((link) => link.label === 'relation').map((link) => ({ source: endpointId(link.source), target: endpointId(link.target), weight: link.count ?? 1 }));
    // an arrow between two projects is drawn between their blocks (see linksBetweenProjects): one between clusters would cross them
    this.pairs = substantialLinks(clusterLinks(usage, view.membership, Infinity), (a, b) => showsDetail(checked, a, b) || a === selected || b === selected, { ...SUBSTANTIAL, minShare: share }).filter(
      (pair) => !this.inOtherProjects(pair.from, pair.to, view) && (utilities || !(isUtilities(pair.from) || isUtilities(pair.to))),
    );
    this.pairsFor = { signature: view.signature, links, checked, selected, share, utilities };
    const weights = this.pairs.map((pair) => pair.forward + pair.backward);
    this.range.set(weights.length === 0 ? null : { min: Math.min(...weights), max: Math.max(...weights) });
    return this.pairs;
  }


  /** True when both clusters are known to be in a project and not the same one. */
  inOtherProjects(a: string, b: string, view: ClusterView): boolean {
    const projectOf = (key: string): string | undefined => view.byKey.get(key)?.members.map((id) => view.nodeProject.get(id)).find((project) => project !== undefined);
    const first = projectOf(a);
    const second = projectOf(b);
    return first !== undefined && second !== undefined && first !== second;
  }

  /** The links between the project blocks, summed per pair. */
  betweenProjects(view: ClusterView): readonly ClusterLink[] {
    const links = this.linksDrawn();
    const share = this.visual.config().links.betweenMinShare;
    const known = this.projectPairs;
    if (known && known.links === links && known.nodes === view.nodeProject && known.share === share) return known.pairs;
    const usage = links.filter((link) => link.label === 'relation').map((link) => ({ source: endpointId(link.source), target: endpointId(link.target), weight: link.count ?? 1 }));
    const pairs = substantialLinks(clusterLinks(usage, view.nodeProject, Infinity), () => false, { ...SUBSTANTIAL, minShare: share });
    this.projectPairs = { links, nodes: view.nodeProject, share, pairs };
    return pairs;
  }

  /** A project block as the ball an arrow joins: its middle, with its border for the end of the arrow. */
  blockBalls(blocks: readonly ProjectBlock[]): ReadonlyMap<string, Ball> {
    if (this.ballsFor?.blocks === blocks) return this.ballsFor.balls;
    const balls = new Map(blocks.map((block) => [block.id, { center: block.center, radius: Math.min(block.width, block.height) / 2, half: { x: block.width / 2, y: block.height / 2 } }] as const));
    this.ballsFor = { blocks, balls };
    return balls;
  }
}
