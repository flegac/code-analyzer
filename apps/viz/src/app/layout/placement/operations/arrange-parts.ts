import type { Point } from '../../clusters/operations/point';
import type { LanguageBox } from '../../clusters/operations/project-block';
import type { CodeGraph } from '../../../graph/model/code-graph';
import { TARGET_ASPECT, arrangeBlocks } from '../../clusters/spheres/project-arrange';
import { type BlockArrangement, type BlockSize } from '../../clusters/spheres/block-arrangement';
import { packSilos } from '../../clusters/spheres/silo-arrange';
import { projectUses } from '../../clusters/spheres/project-blocks';
import { languageBoxes, languageFrame } from './language-boxes';
import { type ClearanceLink, clearLinks } from './link-clearance';

/** Moving blocks aside from the links may enlarge the area of the drawing by this much, as long as it does not get more elongated than before or than `MAX_ASPECT`. */
export const MAX_CLEARANCE_GROWTH = 1.15;

export const MAX_ASPECT = 2;

/** The boxes of the languages stand this many gaps apart: they are the big shapes of the drawing and must not touch. */
export const LANGUAGE_GAP_FACTOR = 4;

/** The drawing of a language is about as wide as it is high. */
const SILO_ASPECT = 1;

export interface Parts {
  graph: CodeGraph;
  projectOf: ReadonlyMap<string, string>;
  sizes: readonly BlockSize[];
  /** The language of each project; the blocks of a language stand in a box of their own when `silos`. */
  languageOf: ReadonlyMap<string, string>;
  silos: boolean;
  /** Where a node stands from the middle of its block, to keep the links beside the blocks. */
  inBlock: (id: string) => Point | undefined;
  gap: number;
  /** The room between the boxes of the languages. */
  boxGap?: number;
  unit: number;
}

const reach = (sizes: readonly BlockSize[], centers: ReadonlyMap<string, Point>): { width: number; height: number } => {
  const edges = sizes.map((size) => ({ left: centers.get(size.id)!.x - size.width / 2, right: centers.get(size.id)!.x + size.width / 2, bottom: centers.get(size.id)!.y - size.height / 2, top: centers.get(size.id)!.y + size.height / 2 }));
  return { width: Math.max(...edges.map((e) => e.right)) - Math.min(...edges.map((e) => e.left)), height: Math.max(...edges.map((e) => e.top)) - Math.min(...edges.map((e) => e.bottom)) };
};

/**
 * Where the blocks stand. Without silos, all in layers. With silos, each language is arranged on its own, from the uses
 * inside it and as square as it can be, and framed in a box; the boxes are then arranged from their sizes.
 */
export function arrangeParts({ graph, projectOf, sizes, languageOf, silos, inBlock, gap, boxGap = gap * LANGUAGE_GAP_FACTOR, unit }: Parts): { arrangement: BlockArrangement; languageBoxes: LanguageBox[] } {
  const uses = projectUses(graph, projectOf);
  const related = new Set([...uses.keys()].flatMap((key) => key.split('\u0000')));
  const idle = new Set(sizes.filter((size) => !related.has(size.id)).map((size) => size.id));

  const arrangeGroup = (group: readonly BlockSize[], aspect: number): BlockArrangement => {
    const ids = new Set(group.map((size) => size.id));
    const inside = new Map([...uses].filter(([key]) => key.split('\u0000').every((id) => ids.has(id))));
    const base = arrangeBlocks(group, inside, gap, { idle: new Set([...idle].filter((id) => ids.has(id))), languages: languageOf }, aspect);
    const crossings: ClearanceLink[] = [];
    for (const edge of graph.edges) {
      const from = projectOf.get(edge.source);
      const to = projectOf.get(edge.target);
      const sourceOffset = inBlock(edge.source);
      const targetOffset = inBlock(edge.target);
      if (edge.kind !== 'contains' && from !== undefined && to !== undefined && from !== to && ids.has(from) && ids.has(to) && sourceOffset && targetOffset) {
        crossings.push({ source: from, target: to, sourceOffset, targetOffset });
      }
    }
    // links run beside the blocks, not through them
    const moved = clearLinks(group.map((size) => ({ ...size, center: base.centers.get(size.id)!, room: base.slack.get(size.id) })), crossings, { clearance: gap / 4, gap });
    // a compact drawing comes before clear links: when the moves widen it too much they are given up
    const before = reach(group, base.centers);
    const after = reach(group, moved);
    const elongation = (reached: { width: number; height: number }): number => Math.max(reached.width / reached.height, reached.height / reached.width);
    const proportionate = after.width * after.height <= before.width * before.height * MAX_CLEARANCE_GROWTH && elongation(after) <= Math.max(elongation(before), MAX_ASPECT);
    return { ...base, centers: proportionate ? moved : base.centers };
  };

  if (!silos) return { arrangement: arrangeGroup(sizes, TARGET_ASPECT), languageBoxes: [] };

  const groups = new Map<string, BlockSize[]>();
  for (const size of sizes) groups.set(languageOf.get(size.id) ?? '', [...(groups.get(languageOf.get(size.id) ?? '') ?? []), size]);
  const frames = new Map<string, ReturnType<typeof languageFrame>>();
  const { arrangement, boxes } = packSilos(
    [...groups].map(([id, group]) => ({ id, sizes: group, arrangement: arrangeGroup(group, SILO_ASPECT) })),
    (language, content) => {
      // blocks with no known language are not boxed
      if (language === '') return content;
      const frame = languageFrame(language, content, unit);
      frames.set(language, frame);
      return frame;
    },
    uses,
    gap,
    boxGap,
  );
  return { arrangement, languageBoxes: languageBoxes(new Map([...boxes].filter(([id]) => frames.has(id))), frames) };
}
