/** The caption of a project block. */

import { CaptionLayout } from '../cluster/project-block';

/** Width of a character of a caption, in line heights. */
export const CHAR_WIDTH = 0.6;

/** Room around the text of a caption, in line heights. */
export const CAPTION_PAD = 0.6;

export const LINE_SPACING = 1.25;

export const MAX_CAPTION_LINES = 3;

/** The smallest line of a caption, in node radii, and its share of the block it names. */
export const MIN_LINE_RADII = 3;

export const LINE_SHARE = 0.07;

/** The pieces of a caption a line may begin with: the parts of the path (cut after `/`, `-`, `_`, `.`), then the languages and the size. */
export function captionPieces(label: string, languages: readonly string[], nodeCount: number): string[] {
  const path = label.split(/(?<=[/\-_.])/).filter((piece) => piece !== '');
  const facts = [languages.slice(0, 3).join(' + '), `${nodeCount} nodes`].filter((fact) => fact !== '');
  return [...path, ...facts.map((fact) => ` · ${fact}`)];
}

/** Cuts the pieces into `count` consecutive lines, the longest as short as it can be (linear partition). */
export function balance(pieces: readonly string[], count: number): string[] {
  const size = pieces.length;
  const prefix = pieces.reduce((sums, piece) => [...sums, sums[sums.length - 1] + piece.length], [0]);
  const span = (from: number, to: number): number => prefix[to] - prefix[from];
  const best: number[][] = Array.from({ length: count + 1 }, () => Array<number>(size + 1).fill(Infinity));
  const cut: number[][] = Array.from({ length: count + 1 }, () => Array<number>(size + 1).fill(0));
  best[0][0] = 0;
  for (let lines = 1; lines <= count; lines++) {
    for (let end = lines; end <= size; end++) {
      for (let from = lines - 1; from < end; from++) {
        const cost = Math.max(best[lines - 1][from], span(from, end));
        if (cost < best[lines][end]) {
          best[lines][end] = cost;
          cut[lines][end] = from;
        }
      }
    }
  }
  const lines: string[] = [];
  for (let end = size, remaining = count; remaining > 0; remaining--) {
    const from = cut[remaining][end];
    lines.unshift(pieces.slice(from, end).join('').replace(/^\s*·?\s*/, ''));
    end = from;
  }
  return lines;
}

/**
 * Puts the caption of a block in a band of its own above its rendering, on as many lines (one to three, cut between the
 * parts of the name) as bring the whole block nearest to a square, which is what packs best. The block is as wide as the
 * rendering or the caption, whichever is wider. The text is as big as the one of the biggest block (`reference`), so
 * that the names of small and big projects read alike.
 */
export function layoutCaption(pieces: readonly string[], content: { width: number; height: number }, unit: number, reference = 0): CaptionLayout {
  const lineHeight = Math.max(MIN_LINE_RADII * unit, LINE_SHARE * Math.max(content.width, content.height, reference));
  const candidates = Array.from({ length: Math.min(MAX_CAPTION_LINES, Math.max(1, pieces.length)) }, (_, index) => {
    const lines = balance(pieces, index + 1);
    const text = (Math.max(...lines.map((line) => line.length)) * CHAR_WIDTH + 2 * CAPTION_PAD) * lineHeight;
    const width = Math.max(content.width, text);
    const band = ((index + 1) * LINE_SPACING + CAPTION_PAD) * lineHeight;
    return { lines, lineHeight, band, width, text, score: Math.abs(Math.log(width / (content.height + band))) };
  });
  // as few lines as the rendering allows; when the name is wider than it whatever the lines, the nearest to a square
  const fitting = candidates.find((candidate) => candidate.text <= content.width);
  const chosen = fitting ?? candidates.reduce((best, candidate) => (candidate.score < best.score - 1e-9 ? candidate : best));
  return { lines: chosen.lines, lineHeight: chosen.lineHeight, band: chosen.band, width: chosen.width };
}
