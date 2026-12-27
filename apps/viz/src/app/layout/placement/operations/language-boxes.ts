import type { LanguageBox } from '../../clusters/operations/project-block';
import { layoutCaption } from '../../clusters/spheres/project-captions';
import type { SiloBox } from '../../clusters/spheres/silo-arrange';

/** A language box is this many times the line height of a project title at least: the names of the languages come first. */
const TITLE_SCALE = 2;

/** The box of a language around `content`: the name goes in a band on top, which makes the box higher. */
export function languageFrame(language: string, content: { width: number; height: number }, unit: number): Pick<LanguageBox, 'width' | 'height' | 'caption'> {
  // a silo can hold thousands of cards: the name keeps the size of a title, not of everything inside the box
  const caption = layoutCaption([language], { width: Math.min(content.width, 40 * unit), height: Math.min(content.height, 40 * unit) }, unit * TITLE_SCALE);
  return { width: Math.max(content.width, caption.width), height: content.height + caption.band, caption };
}

/** The boxes as they stand once the silos are placed. */
export const languageBoxes = (boxes: ReadonlyMap<string, SiloBox>, frames: ReadonlyMap<string, Pick<LanguageBox, 'caption'>>): LanguageBox[] =>
  [...boxes].map(([language, box]) => ({ language, ...box, caption: frames.get(language)!.caption }));
