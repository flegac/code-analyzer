import chroma from 'chroma-js';

import type { NodeKind } from '../../graph/model/code-graph';

export const NODE_SHAPES = ['sphere', 'square', 'diamond', 'triangle', 'hexagon', 'ring'] as const;
export type NodeShape = (typeof NODE_SHAPES)[number];

/** How the nodes of one type look; independent of the layout algorithm placing them. */
export interface NodeStyle {
  color: string;
  shape: NodeShape;
  /** Multiplies the radius of the node. */
  size: number;
}

/** Kinds sharing the same data-oriented role can be drawn alike. */
export interface TypeMerge {
  /** Fields, variables and constants. */
  data: boolean;
  /** Functions and methods. */
  transformations: boolean;
  /** Classes, interfaces and enums. */
  types: boolean;
}

export interface TypesConfig {
  /** `type`: the style of the node's type; `group`: the palette of the cluster it belongs to. */
  colorBy: 'type' | 'group';
  merge: TypeMerge;
  styles: Record<string, NodeStyle>;
}

const MERGED_KEY: Record<keyof TypeMerge, string> = { data: 'data', transformations: 'transformation', types: 'type' };

const GROUP_OF: Record<NodeKind, keyof TypeMerge | null> = {
  package: null,
  module: null,
  class: 'types',
  interface: 'types',
  enum: 'types',
  field: 'data',
  variable: 'data',
  constant: 'data',
  function: 'transformations',
  method: 'transformations',
  symbol: null,
  model: null,
  service: null,
  schema: null,
  table: null,
  view: null,
  column: null,
};

/** Key of the style a kind is drawn with: its own, or the one of its merged group. */
export function styleKey(kind: NodeKind, merge: TypeMerge): string {
  const group = GROUP_OF[kind];
  return group !== null && merge[group] ? MERGED_KEY[group] : kind;
}

/** Keys of the styles in use, in display order. */
export function styleKeys(merge: TypeMerge): string[] {
  const keys = new Set<string>();
  for (const kind of Object.keys(GROUP_OF) as NodeKind[]) keys.add(styleKey(kind, merge));
  return [...keys];
}

export const STYLE_LABELS: Record<string, string> = {
  package: 'Package (folder)',
  module: 'Module (file)',
  class: 'Class',
  interface: 'Interface',
  enum: 'Enum',
  type: 'Class, interface, enum',
  field: 'Field',
  variable: 'Variable',
  constant: 'Constant',
  data: 'Field, variable, constant',
  function: 'Function',
  method: 'Method',
  transformation: 'Function, method',
  symbol: 'External symbol',
  model: 'Data class (the data of a cluster)',
  service: 'Service class (the operations of a cluster)',
  schema: 'Schema (of a database)',
  table: 'Table',
  view: 'View',
  column: 'Column',
};

const style = (color: string, shape: NodeShape, size = 1): NodeStyle => ({ color, shape, size });

export const DEFAULT_TYPES: TypesConfig = {
  colorBy: 'type',
  merge: { data: false, transformations: false, types: false },
  styles: {
    package: style('#7f8c9a', 'square', 1.3),
    module: style('#4f8cff', 'square', 1.1),
    class: style('#f5a623', 'hexagon'),
    interface: style('#f8d66d', 'ring'),
    enum: style('#c678dd', 'diamond'),
    type: style('#f5a623', 'hexagon'),
    field: style('#2ecc71', 'sphere', 0.7),
    variable: style('#1abc9c', 'sphere', 0.7),
    constant: style('#16a085', 'diamond', 0.6),
    data: style('#2ecc71', 'sphere', 0.8),
    function: style('#e74c3c', 'triangle'),
    method: style('#ff7675', 'triangle', 0.85),
    transformation: style('#e74c3c', 'triangle'),
    symbol: style('#95a5a6', 'ring', 0.7),
    model: style('#2ecc71', 'square', 1.2),
    service: style('#f39c12', 'square', 1.2),
    schema: style('#7f8c9a', 'square', 1.3),
    table: style('#4f8cff', 'square', 1.2),
    view: style('#c678dd', 'diamond', 1.1),
    column: style('#2ecc71', 'sphere', 0.7),
  },
};

export function styleOf(types: TypesConfig, kind: NodeKind): NodeStyle {
  const key = styleKey(kind, types.merge);
  return types.styles[key] ?? DEFAULT_TYPES.styles[key] ?? DEFAULT_TYPES.styles['symbol'];
}

/** How much lighter (+) or darker (-) a style is drawn than the colour of its cluster, so that kinds read apart inside it. */
const SHADE: Record<string, number> = {
  field: 0.2,
  variable: 0.12,
  constant: 0.04,
  data: 0.14,
  function: -0.06,
  method: -0.14,
  transformation: -0.1,
  class: 0.06,
  interface: 0.1,
  enum: 0.02,
  type: 0.06,
  package: -0.24,
  module: -0.18,
  symbol: 0,
};
const MIN_LIGHTNESS = 0.3;
const MAX_LIGHTNESS = 0.9;

/** The colour of a node of style `key` in a cluster of colour `base`: the same hue, a lightness of its own. */
export function shadeOf(base: string, key: string): string {
  const color = chroma(base);
  const lightness = color.get('oklch.l') as number;
  const shifted = Math.min(MAX_LIGHTNESS, Math.max(MIN_LIGHTNESS, lightness + (SHADE[key] ?? 0)));
  return color.set('oklch.l', shifted).hex();
}
