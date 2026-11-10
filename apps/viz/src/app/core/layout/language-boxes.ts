import type { Point } from '../cluster/cluster-bounds';
import type { LanguageBox } from '../cluster/project-block';
import { layoutCaption } from '../projects/project-captions';

interface Placed {
  center: Point;
  width: number;
  height: number;
}

/** A language box is this many times the line height of a project title at least: the names of the languages come first. */
const TITLE_SCALE = 2;

/**
 * One box around the blocks of each language, a margin wider than they are, with the name of the language on top.
 * Blocks with no language (`''`) are not boxed.
 */
export function languageBoxes(blocks: ReadonlyMap<string, Placed>, languageOf: ReadonlyMap<string, string>, margin: number, unit: number): LanguageBox[] {
  const byLanguage = new Map<string, Placed[]>();
  for (const [id, block] of blocks) {
    const language = languageOf.get(id) ?? '';
    if (language !== '') byLanguage.set(language, [...(byLanguage.get(language) ?? []), block]);
  }
  return [...byLanguage].map(([language, placed]) => {
    const left = Math.min(...placed.map((b) => b.center.x - b.width / 2)) - margin;
    const right = Math.max(...placed.map((b) => b.center.x + b.width / 2)) + margin;
    const bottom = Math.min(...placed.map((b) => b.center.y - b.height / 2)) - margin;
    const top = Math.max(...placed.map((b) => b.center.y + b.height / 2)) + margin;
    const content = { width: right - left, height: top - bottom };
    const caption = layoutCaption([language], content, unit * TITLE_SCALE);
    const width = Math.max(content.width, caption.width);
    return { language, center: { x: (left + right) / 2, y: bottom + (content.height + caption.band) / 2, z: 0 }, width, height: content.height + caption.band, caption };
  });
}
