/** How big a text is: its lines, its characters, and about how many tokens a language model reads in it. */
export interface TextStats {
  lines: number;
  characters: number;
  tokens: number;
}

/** About four characters to a token: a rough figure, enough to tell whether a text fits a prompt. */
const CHARACTERS_PER_TOKEN = 4;

export function textStats(text: string): TextStats {
  return {
    lines: text === '' ? 0 : text.split('\n').length - (text.endsWith('\n') ? 1 : 0),
    characters: text.length,
    tokens: Math.ceil(text.length / CHARACTERS_PER_TOKEN),
  };
}
