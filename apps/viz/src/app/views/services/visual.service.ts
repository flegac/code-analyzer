import { Injectable, inject, signal } from '@angular/core';
import chroma from 'chroma-js';

import type { GraphNode } from '../../graph/model/graph-node';
import { type GraphLink, endpointId } from '../../graph/model/graph.model';
import { REFERENCE_COLORS, edgeColor } from '../../scene/links/edge-colors';
import { VAULT_COLORS, faintLinkColor, vaultLayerColor } from '../../scene/nodes/attribute-colors';
import { VAULT_ATTRIBUTE, VAULT_LAYER_ATTRIBUTE } from '../../graph/model/vault';
import { arrowLayer } from '../../graph/model/vault-direction';
import { KEY_TARGETS, decodeKeys, keyTowards } from '../../graph/model/table-keys';
import { isReached } from '../../scene/nodes/node-appearance';
import { styleOf } from '../../scene/nodes/node-style';
import { nodeTooltipHtml } from '../../scene/nodes/node-tooltip';
import type { NodeVerdict } from '../../analysis/operations/report';
import type { NodeKind } from '../../graph/model/code-graph';
import { DEFAULT_VISUAL_CONFIG, type VisualConfig } from '../model/visual-config';
import { type DeepPartial, deepMerge } from '../../shared/util/deep-merge';
import { GraphService } from '../../graph/services/graph.service';

const MAX_NODE_SIZE = 100;

@Injectable({ providedIn: 'root' })
export class VisualService {
  private readonly graphs = inject(GraphService);

  readonly config = signal<VisualConfig>(DEFAULT_VISUAL_CONFIG);

  patch(patch: DeepPartial<VisualConfig> | null | undefined): void {
    this.config.update((config) => deepMerge(config, patch));
  }

  /** How big a node is drawn, with the size slider: the spheres of the clusters do not follow it. */
  expectedRadius(value = 1): number {
    return this.radiusAt(this.config().mesh.scaling, value);
  }

  /** The size of a node the layout is made for: the clusters hold their nodes at this size, however big they are drawn. */
  layoutUnit(): number {
    return this.radiusAt(DEFAULT_VISUAL_CONFIG.mesh.scaling, 1);
  }

  private radiusAt(scaling: number, value: number): number {
    return Math.max(1, Math.cbrt(1 + value)) * scaling * MAX_NODE_SIZE;
  }

  textSize(node: GraphNode): number {
    return this.isFileLevel(node) ? 10 / Math.pow(2, node.id.split('.').length) : 1;
  }

  visibleText(node: GraphNode): boolean {
    const { isVisible, showModule, showClass } = this.config().text;
    if (!isVisible || node.read('labelled') === false) return false;
    return this.isFileLevel(node) ? showModule : showClass;
  }

  /** Packages and modules get the labels of the source tree, the others those of the code. */
  private isFileLevel(node: GraphNode): boolean {
    const kind = node.read('kind');
    return kind === 'package' || kind === 'module';
  }

  visibleMesh(node: GraphNode): boolean {
    const degrees = {
      relation: node.readList('relation.out').length + node.readList('relation.in').length,
      hierarchy: node.readList('hierarchy.out').length + node.readList('hierarchy.in').length,
    };
    return isReached(degrees, this.config().links.hierarchy.isVisible) && this.config().mesh.isVisible;
  }

  textFormatter(parts: string[]): string {
    const last = parts[parts.length - 1] ?? '';
    if (parts.length <= 1) return last;
    return last.includes('::') ? (last.split('::').pop() ?? last) : last;
  }

  nodeTooltip(node: GraphNode, problems?: NodeVerdict): string {
    const kind = node.read<string>('kind');
    return nodeTooltipHtml({
      id: node.id,
      info: node.readAll(),
      users: node.readList('relation.in').length,
      used: node.readList('relation.out').length,
      accent: kind === null ? '#8a94a6' : styleOf(this.config().types, kind as NodeKind).color,
      problems,
    });
  }

  /** Link thickness; by occurrences in the code when `widthByCount` is on (square root: heavy links stay readable). */
  linkWidth(link: GraphLink): number {
    const { links } = this.config();
    if (link.label === 'hierarchy') return 10;
    return links.widthByCount ? links.width * Math.sqrt(link.count ?? 1) : links.width;
  }

  /**
   * True for a link between two sub-projects that is not drawn: a containment always (the sub-projects stand apart,
   * their folders are not one tree), any other one when the links between sub-projects are hidden.
   */
  hidesAcrossProjects(link: GraphLink): boolean {
    if (!this.isCrossProject(link)) return false;
    return link.label === 'hierarchy' || !this.config().links.crossProject.isVisible;
  }

  /**
   * True for a link between two different sub-projects: the blocks the layout put its ends in, else their projects. A
   * folder holding nodes of several blocks stands between them: its links go from one block to another.
   */
  isCrossProject(link: GraphLink): boolean {
    const ends = [link.source, link.target].map((end) => this.graphs.findNode(endpointId(end)));
    if (ends.some((node) => node?.read<boolean>('spansBlocks') === true)) return true;
    const projectOf = (id: string) => {
      const node = this.graphs.findNode(id);
      return node?.read<string>('block') ?? node?.read<string>('project') ?? null;
    };
    const from = projectOf(endpointId(link.source));
    const to = projectOf(endpointId(link.target));
    return from !== null && to !== null && from !== to;
  }

  /**
   * `vault` tells whether the view is the Data Vault layout: only there do the vault conventions colour references.
   * `boxes`, the colours of the boxes of a data model (its schemas): a reference from one box to another wears the
   * colour of the box it leaves.
   */
  linkColor(link: GraphLink, vault = true, boxes?: ReadonlyMap<string, string>): string {
    const { links } = this.config();
    if (link.label === 'hierarchy') return links.hierarchy.color;
    if (link.kind === 'references') {
      if (vault) {
        const source = this.graphs.findNode(endpointId(link.source));
        const target = this.graphs.findNode(endpointId(link.target));
        const from = source?.read<string>(VAULT_ATTRIBUTE);
        const to = target?.read<string>(VAULT_ATTRIBUTE);
        // across layers, an arrow wears the colour of the layer it visually leaves. A reversed vault relation puts its
        // arrow at the other end, so the layer it comes from is the target of the reference, not its source.
        const fromLayer = source?.read<string>(VAULT_LAYER_ATTRIBUTE);
        const toLayer = target?.read<string>(VAULT_LAYER_ATTRIBUTE);
        const originColor = source !== undefined && target !== undefined ? vaultLayerColor(arrowLayer(source, target)) : null;
        // Other stands beside the vault: its links keep a trace of their layer's colour, faded towards grey
        if (to === 'other' || toLayer === 'Other') return originColor === null ? VAULT_COLORS.other : faintLinkColor(originColor);
        if (fromLayer !== null && toLayer !== null && fromLayer !== toLayer && originColor !== null) return originColor;
        // a link between vault tables takes the colour of the link it leaves, even when it reaches a hub
        if (from === 'link' && to === 'hub') return source?.read<string>('color') ?? VAULT_COLORS.link;
        // a satellite's link to its hub or its link takes the colour of what it describes
        if (from === 'satellite' && (to === 'hub' || to === 'link')) return target?.read<string>('color') ?? VAULT_COLORS[to];
        // a mart card borrows the colour of the cluster or card it hangs off
        if (source?.read<string>(VAULT_LAYER_ATTRIBUTE) === 'Information Mart') {
          const color = target?.read<string>('color');
          if (color) return color;
        }
      }
      if (boxes) {
        // between two schemas, a reference wears the colour of the one it leaves (see `PhysicsService` for the boxes)
        const from = this.graphs.findNode(endpointId(link.source))?.read<string>('block');
        const to = this.graphs.findNode(endpointId(link.target))?.read<string>('block');
        const color = from && to && from !== to ? boxes.get(from) : undefined;
        if (color) return color;
      }
      return this.referenceColor(link);
    }
    const typed = link.kind ? edgeColor(link.kind) : undefined;
    if (typed) return typed;

    const source = this.graphs.findNode(endpointId(link.source));
    const target = this.graphs.findNode(endpointId(link.target));
    const metric = (node: GraphNode | undefined) => node?.read<number>(links.metrics) ?? 0;
    const ratio = Math.min(1, Math.max(0, (metric(source) + metric(target)) / 2));
    return chroma.mix(links.colorLow, links.colorHigh, ratio, 'rgb').css();
  }

  /** A reference of a data model, in the colour of the key making it: declared by the database or read from the names. */
  private referenceColor(link: GraphLink): string {
    const source = this.graphs.findNode(endpointId(link.source));
    const key = source && keyTowards(decodeKeys(source.read<string>(KEY_TARGETS)), endpointId(link.target));
    return key?.inferred ? REFERENCE_COLORS.inferred : REFERENCE_COLORS.declared;
  }
}
