import * as THREE from 'three';

import { inkOn } from '../labels/ink';
import { CARD_LINES, CARD_LINE_IN_RADII, CARD_PX, CARD_TOGGLE_PX, NAME_CARD_SCALE, NAME_SEPARATOR, cardPixels, nameCardPixels } from '../../graph/model/data-class';
import type { GraphNode, NodeMeshes } from '../../graph/model/graph-node';
import { CARD_ROLES, roleColor } from './card-roles';
import type { NodeAppearance } from './node-appearance';
import { LABEL_RENDER_ORDER } from '../labels/text-sprite';

const FONT_PX = 15;
const TITLE_FONT_PX = 18;
const PIXEL_RATIO = 2;
const DEFAULT_COLOR = '#2ecc71';
const MONO = 'ui-monospace, Menlo, Consolas, monospace';

/** What is not in its place in the code is written in red. */
const AWAY_COLOR = '#ff6b6b';

interface Row {
  text: string;
  /** The member the row stands for; null for the row counting the others. */
  id: string | null;
  away: boolean;
}

const listOf = (node: GraphNode, label: string): string[] => (node.read<string>(label) ?? '').split(NAME_SEPARATOR).filter((name) => name !== '');

/** The rows of one section of a card: the names it lists, then a row counting the others. */
function rowsOf(node: GraphNode, role: 'data' | 'operation', total: string): Row[] {
  const listed = listOf(node, `${role}Names`);
  const ids = listOf(node, `${role}Ids`);
  const away = new Set(listOf(node, `${role}Away`));
  const count = node.read<number>(total) ?? listed.length;
  const shown: Row[] = listed.slice(0, CARD_LINES).map((text, index) => ({ text, id: ids[index] ?? null, away: away.has(ids[index] ?? '') }));
  return [...shown, ...(count > shown.length ? [{ text: `… ${count - shown.length} more`, id: null, away: false }] : [])];
}

interface Band {
  top: number;
  bottom: number;
  id: string | null;
}

/**
 * A class drawn as a card, like UML: the name on top (with what it is, `«struct»`, above it), then the sections it
 * has: the data it holds, the operations it offers. A sprite, so that it always faces the camera; the links end at its middle.
 */
export class ClassCard implements NodeMeshes {
  readonly mesh: THREE.Sprite;
  private readonly material: THREE.SpriteMaterial;
  private aspect = 1;
  private lines = 1;
  private bands: Band[] = [];
  private pixelHeight = 1;
  private pixelWidth = 1;
  /** A card reduced to its name, until it is opened; its text is drawn bigger, open or closed. */
  private open = false;
  private scale = 1;
  private color = DEFAULT_COLOR;
  /** What the card was last drawn from: drawing it again from the same is not done. */
  private drawnFrom = '';

  constructor(
    private readonly node: GraphNode,
    private readonly appearance: NodeAppearance,
  ) {
    this.material = new THREE.SpriteMaterial({ transparent: true, depthTest: false, depthWrite: false });
    this.mesh = new THREE.Sprite(this.material);
    this.mesh.renderOrder = LABEL_RENDER_ORDER - 1;
    this.draw(DEFAULT_COLOR);
    this.resize();
  }

  /** The card is part of the node: only the labels of the operations come and go with the label settings. */
  setLabelVisible(): void {}

  labelSize(): null {
    return null;
  }

  recolor(color: string): void {
    this.draw(color);
  }

  /** Opens or closes a card shown by its name when `u`, `v` (from the bottom left) is on its button; false elsewhere. */
  toggleAt(u: number, v: number): boolean {
    if (!this.reducible()) return false;
    const fromRight = (1 - u) * this.pixelWidth;
    const fromTop = (1 - v) * this.pixelHeight;
    if (fromRight > CARD_TOGGLE_PX + CARD_PX.pad / 2 || fromTop > CARD_PX.titleLine + CARD_PX.stereotype + 8) return false;
    this.open = !this.open;
    // an open card covers its neighbours and the names written over the drawing
    this.mesh.renderOrder = LABEL_RENDER_ORDER + (this.open ? 1 : -1);
    this.draw(this.color);
    return true;
  }

  /** True for a card shown by its name that lists something to open it for. */
  private reducible(): boolean {
    return this.node.read('compact') !== null && (this.node.read('dataNames') !== null || this.node.read('operationNames') !== null);
  }

  /** Size of the card in the scene. */
  extent(): { width: number; height: number } {
    return { width: this.mesh.scale.x, height: this.mesh.scale.y };
  }

  /** The member whose row is at height `v` of the card (0 at the bottom, 1 at the top), if there is one. */
  memberAt(v: number): string | null {
    const y = (1 - v) * this.pixelHeight;
    return this.bands.find((band) => y >= band.top && y < band.bottom)?.id ?? null;
  }

  /** How far above the middle of the card the row of `member` stands, in the scene; null when the card does not list it. */
  rowOffset(member: string): number | null {
    const band = this.bands.find((entry) => entry.id === member);
    if (!band) return null;
    return (0.5 - (band.top + band.bottom) / 2 / this.pixelHeight) * this.mesh.scale.y;
  }

  resize(): void {
    const height = this.lines * CARD_LINE_IN_RADII * this.scale * this.appearance.expectedRadius();
    this.mesh.scale.set(height * this.aspect, height, 1);
  }

  private draw(color: string): void {
    this.color = color;
    const closed = this.node.read('compact') !== null && !this.open;
    const reducible = this.reducible();
    const title = this.node.read<string>('title') ?? this.node.id;
    const kind = this.node.read<string>('stereotype');
    const stereotype = kind && !closed ? `«${kind}»` : null;
    const sections = closed ? [] : [rowsOf(this.node, 'data', 'members'), rowsOf(this.node, 'operation', 'operations')].filter((rows) => rows.length > 0);
    // while a highlight colours the view, a card takes the colour of its verdict, not that of its role (a hub, a service…)
    const toned = this.node.read<boolean>('problemColored') === true || this.node.read<boolean>('highlighted') === true;
    const from = JSON.stringify([color, title, kind, toned, sections, closed]);
    if (from === this.drawnFrom) return;
    this.drawnFrom = from;

    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    if (!context) throw new Error('2D canvas context unavailable');
    const bold = `600 ${TITLE_FONT_PX}px ${MONO}`;
    const plain = `${FONT_PX}px ${MONO}`;
    const small = `italic ${FONT_PX - 3}px ${MONO}`;
    const measure = (font: string, text: string) => ((context.font = font), context.measureText(text).width);
    const widest = Math.max(stereotype ? measure(small, stereotype) : 0, ...sections.flat().map((row) => measure(plain, row.text)));
    const titleChars = measure(bold, title) / CARD_PX.titleChar;
    const button = reducible ? CARD_TOGGLE_PX : 0;
    const measured = closed ? nameCardPixels(titleChars, reducible) : cardPixels(widest / CARD_PX.char, sections.map((rows) => rows.length), stereotype !== null, titleChars + button / CARD_PX.titleChar);
    // as wide as the layout made room for (a table keeps its size, its column types shown or not), wider if its text needs it
    const planned = this.node.read('compact') === null ? this.node.read<number>('cardWidth') : null;
    const height = measured.height;
    const width = planned !== null ? Math.max(measured.width, Math.round((planned * CARD_PX.line) / CARD_LINE_IN_RADII)) : measured.width;
    const header = closed ? height - 2 : CARD_PX.titleLine + 4 + (stereotype ? CARD_PX.stereotype : 0);

    canvas.width = width * PIXEL_RATIO;
    canvas.height = height * PIXEL_RATIO;
    context.scale(PIXEL_RATIO, PIXEL_RATIO);
    const role = toned ? undefined : roleColor(kind);
    // a satellite is coloured after its own hub or link, so it keeps the tone its node was given
    const tint = kind === 'satellite' && !toned ? color : role;
    const outlined = role !== undefined && kind !== undefined && kind !== null && CARD_ROLES[kind]?.outlined === true;
    context.fillStyle = 'rgba(24, 28, 38, 0.92)';
    context.strokeStyle = outlined ? role : color;
    context.lineWidth = outlined ? 3 : 2;
    context.setLineDash(kind === 'service' || kind === 'internal' ? [6, 3] : []);
    context.beginPath();
    context.roundRect(1, 1, width - 2, height - 2, 6);
    context.fill();
    if (tint) {
      context.fillStyle = `${tint}24`;
      context.fill();
    }
    context.stroke();
    context.setLineDash([]);
    context.fillStyle = toned ? color : (role ?? color);
    context.beginPath();
    context.roundRect(1, 1, width - 2, header, [6, 6, 0, 0]);
    context.fill();

    context.textBaseline = 'middle';
    context.fillStyle = inkOn(toned ? color : (role ?? color));
    let y = 3;
    if (stereotype) {
      context.font = small;
      context.fillText(stereotype, CARD_PX.pad, y + CARD_PX.stereotype / 2);
      y += CARD_PX.stereotype;
    }
    context.font = bold;
    context.fillText(title, CARD_PX.pad, y + CARD_PX.titleLine / 2);
    if (reducible) context.fillText(closed ? '▸' : '▾', width - CARD_TOGGLE_PX, y + CARD_PX.titleLine / 2);

    y = header;
    context.font = plain;
    this.bands = [];
    for (const rows of sections) {
      context.strokeStyle = color;
      context.lineWidth = 1;
      context.beginPath();
      context.moveTo(1, y + 0.5);
      context.lineTo(width - 1, y + 0.5);
      context.stroke();
      rows.forEach((row, index) => {
        const top = y + CARD_PX.section / 2 + index * CARD_PX.line;
        this.bands.push({ top, bottom: top + CARD_PX.line, id: row.id });
        context.fillStyle = row.away ? AWAY_COLOR : '#e6edf3';
        context.fillText(row.text, CARD_PX.pad, top + CARD_PX.line / 2);
      });
      y += rows.length * CARD_PX.line + CARD_PX.section;
    }

    this.material.map?.dispose();
    this.material.map = new THREE.CanvasTexture(canvas);
    this.material.needsUpdate = true;
    this.pixelHeight = height;
    this.pixelWidth = width;
    this.scale = this.node.read('compact') === null ? 1 : NAME_CARD_SCALE;
    this.aspect = width / height;
    this.lines = height / CARD_PX.line;
    this.resize();
  }
}
