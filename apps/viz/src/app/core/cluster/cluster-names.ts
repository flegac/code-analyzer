export interface NamingOptions {
  /** Most words in a name. */
  maxWords?: number;
  /** Words are added until this share of the nodes of a cluster has one of them in its id. */
  coverage?: number;
}

const DEFAULT_MAX_WORDS = 3;
const DEFAULT_COVERAGE = 0.7;
/** A word in more than this share of all the nodes tells little (the root package): it is never a name. */
const UBIQUITOUS = 0.5;
/** A word that is not this much more frequent in the cluster than everywhere is not what sets it apart. */
const MIN_LIFT = 1.5;
/** A word is a candidate when this share of the cluster has it. */
const MIN_SHARE = 0.2;
/** Another word must bring this share of the cluster, and score this much of the first one's score. */
const MIN_GAIN = 0.15;
const MIN_RELATIVE_SCORE = 0.4;
/** Words after the first must be this much more frequent in the cluster than everywhere: they are what sets it apart. */
const MIN_EXTRA_LIFT = 2.5;
const FALLBACK_SHARE = 0.9;

const STOP_WORDS = new Set(['src', 'lib', 'main', 'index', 'init', 'mod', 'self', 'this', 'impl', 'test', 'tests', 'the', 'and', 'new', 'get', 'set']);

/** Ids met again from one naming to the next: their words are cut once. */
const MAX_KNOWN_IDS = 100_000;
const knownWords = new Map<string, ReadonlySet<string>>();

/** The words of an id: `a.b::MeshController/update_all` gives `a`, `b`, `mesh`, `controller`, `update`, `all`. */
export function wordsOf(id: string): ReadonlySet<string> {
  const known = knownWords.get(id);
  if (known) return known;
  if (knownWords.size >= MAX_KNOWN_IDS) knownWords.clear();
  const words = cutWords(id);
  knownWords.set(id, words);
  return words;
}

function cutWords(id: string): Set<string> {
  const words = new Set<string>();
  for (const part of id.split(/[^A-Za-z0-9]+/)) {
    for (const piece of part.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2').split(' ')) {
      const word = piece.toLowerCase();
      if (word.length >= 2 && !/^\d+$/.test(word) && !STOP_WORDS.has(word)) words.add(word);
    }
  }
  return words;
}

interface Candidate {
  word: string;
  share: number;
  score: number;
  lift: number;
}

/**
 * A name for each group of nodes, made of the words that dominate their ids: those found in many nodes of the group
 * and much less elsewhere. Words in almost every node of the graph (the root package) are left out, whatever their
 * frequency in the group, and a name is as short as it can be: words are added only while they bring in nodes the
 * first ones leave out, up to `maxWords`. Two groups never get the same name.
 */
export function nameClusters(groups: ReadonlyMap<string, readonly string[]>, { maxWords = DEFAULT_MAX_WORDS, coverage = DEFAULT_COVERAGE }: NamingOptions = {}): Map<string, string> {
  const words = new Map<string, ReadonlySet<string>[]>();
  const everywhere = new Map<string, number>();
  let total = 0;
  for (const [key, ids] of groups) {
    const perNode = ids.map(wordsOf);
    words.set(key, perNode);
    total += ids.length;
    for (const node of perNode) for (const word of node) everywhere.set(word, (everywhere.get(word) ?? 0) + 1);
  }

  const ranked = new Map<string, Candidate[]>();
  const chosen = new Map<string, string[]>();
  for (const [key, perNode] of words) {
    const candidates = candidatesOf(perNode, everywhere, total, groups.size === 1);
    ranked.set(key, candidates);
    chosen.set(key, pick(candidates, perNode, maxWords, coverage));
  }
  return unique(groups, ranked, chosen);
}

function candidatesOf(perNode: readonly ReadonlySet<string>[], everywhere: ReadonlyMap<string, number>, total: number, alone: boolean): Candidate[] {
  const counts = new Map<string, number>();
  for (const node of perNode) for (const word of node) counts.set(word, (counts.get(word) ?? 0) + 1);

  const size = perNode.length;
  const minShare = size < 5 ? 0.5 : MIN_SHARE;
  const found: Candidate[] = [];
  for (const [word, count] of counts) {
    const share = count / size;
    const overall = Math.max((everywhere.get(word) ?? count) / total, 1 / total);
    if (share < minShare) continue;
    if (alone ? share >= FALLBACK_SHARE : overall >= UBIQUITOUS || share / overall < MIN_LIFT) continue;
    found.push({ word, share, lift: share / overall, score: alone ? share : share * Math.log(1 / overall) });
  }
  return found.sort((a, b) => b.score - a.score || a.word.localeCompare(b.word));
}

function pick(candidates: readonly Candidate[], perNode: readonly ReadonlySet<string>[], maxWords: number, coverage: number): string[] {
  if (candidates.length === 0) return [];
  const chosen = [candidates[0]];
  const covered = new Set(perNode.flatMap((node, index) => (node.has(candidates[0].word) ? [index] : [])));

  while (chosen.length < maxWords && covered.size / perNode.length < coverage) {
    let best: { candidate: Candidate; gain: number[] } | null = null;
    for (const candidate of candidates) {
      if (chosen.includes(candidate) || candidate.score < chosen[0].score * MIN_RELATIVE_SCORE || candidate.lift < MIN_EXTRA_LIFT) continue;
      const gain = perNode.flatMap((node, index) => (!covered.has(index) && node.has(candidate.word) ? [index] : []));
      if (gain.length / perNode.length >= MIN_GAIN && (best === null || gain.length > best.gain.length)) best = { candidate, gain };
    }
    if (best === null) break;
    chosen.push(best.candidate);
    best.gain.forEach((index) => covered.add(index));
  }
  return chosen.map(({ word }) => word);
}

/** Gives groups that came to the same name one more word each, then a number. */
function unique(
  groups: ReadonlyMap<string, readonly string[]>,
  ranked: ReadonlyMap<string, readonly Candidate[]>,
  chosen: ReadonlyMap<string, string[]>,
): Map<string, string> {
  const names = new Map<string, string>();
  const label = (list: readonly string[], key: string) => (list.length > 0 ? list.join(', ') : `cluster ${key}`);
  for (const [key] of groups) names.set(key, label(chosen.get(key) ?? [], key));

  const bySize = (a: string, b: string) => (groups.get(b)?.length ?? 0) - (groups.get(a)?.length ?? 0) || a.localeCompare(b);
  const same = new Map<string, string[]>();
  for (const [key, name] of names) same.set(name, [...(same.get(name) ?? []), key]);

  for (const [name, keys] of same) {
    if (keys.length < 2) continue;
    const used = new Set(names.values());
    keys.sort(bySize).forEach((key, index) => {
      const list = chosen.get(key) ?? [];
      const extra = (ranked.get(key) ?? []).map(({ word }) => word).find((word) => !list.includes(word));
      const longer = extra !== undefined ? label([...list, extra], key) : name;
      const candidate = index === 0 ? name : longer !== name && !used.has(longer) ? longer : `${name} (${index + 1})`;
      used.add(candidate);
      names.set(key, candidate);
    });
  }
  return names;
}
