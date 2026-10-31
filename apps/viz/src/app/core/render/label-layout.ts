/**
 * Chooses which labels to draw when too many nodes crowd the screen, then names the crowded areas.
 *
 * Labels are placed greedily by priority: one that would overlap a label already placed is hidden.
 * The hidden ones of a zone are summed up by a single area label: their common package when they
 * share one, else their most important names.
 */

export interface WorldPoint {
  x: number;
  y: number;
  z: number;
}

export interface LabelCandidate {
  id: string;
  /** Screen position of the node, in pixels. */
  x: number;
  y: number;
  /** Size the label would have on screen, in pixels. */
  width: number;
  height: number;
  /** Higher wins a place. */
  priority: number;
  /** Dotted path of the package or module holding the node. */
  path: string;
  /** Short name, listed in an area label when there is no common package. */
  name: string;
  world: WorldPoint;
  /** Always shown, even over others. */
  pinned: boolean;
  /** Too small to be read: left to the area labels. */
  legible: boolean;
  /** Pixels one unit of the scene spans at the node: shrinks as the node gets farther. */
  pxPerWorld: number;
}

export interface AreaLabel {
  text: string;
  members: number;
  /** Screen centre of the hidden nodes. */
  x: number;
  y: number;
  /** Where the label stands in the scene: the centre of the hidden nodes. */
  world: WorldPoint;
  /** Height of the label on screen, in pixels. */
  height: number;
  /** Pixels the label is moved down (negative: up) to stay clear of the other labels. */
  dy: number;
}

export interface LabelLayoutOptions {
  /** Margin around labels, 1 is the default. */
  spacing: number;
  areaLabels: boolean;
  /** Size of the zones summed up by one area label, in pixels. */
  areaCell: number;
  /** Hidden nodes a zone needs to get an area label. */
  minArea: number;
  /** Height of an area label in the scene, so that it shrinks with the distance like the node labels. */
  areaWorldHeight: number;
  /** Area labels smaller than this on screen are not drawn. */
  minAreaPx: number;
}

/** Font size and padding of the pill an area label is drawn on, in pixels of its texture. */
export const AREA_FONT_PX = 14;
export const AREA_PADDING_PX = 6;
export const AREA_CHAR_EM = 0.55;

/** Width of an area label of `height` pixels, from its text. */
export const areaWidth = (text: string, height: number): number =>
  (height * (text.length * AREA_CHAR_EM * AREA_FONT_PX + 2 * AREA_PADDING_PX)) / (AREA_FONT_PX + 2 * AREA_PADDING_PX);

export const DEFAULT_LAYOUT_OPTIONS: LabelLayoutOptions = {
  spacing: 1,
  areaLabels: true,
  areaCell: 170,
  minArea: 3,
  areaWorldHeight: 22,
  minAreaPx: 6,
};

export interface LabelLayout {
  shown: ReadonlySet<string>;
  areas: readonly AreaLabel[];
}

interface Rect {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

const BUCKET = 64;
const MARGIN = 4;
const MAX_PREFIX_SEGMENTS = 2;
const LISTED_NAMES = 3;
/** Where an area label is tried, in label heights from the centre of its nodes. */
const AREA_SHIFTS = [0, -1, 1, -2, 2, -3, 3];

/** Rectangles bucketed by position, to find the ones near another quickly. */
class RectIndex {
  private readonly buckets = new Map<string, Rect[]>();

  add(rect: Rect): void {
    for (const key of this.keys(rect)) {
      const bucket = this.buckets.get(key);
      if (bucket) bucket.push(rect);
      else this.buckets.set(key, [rect]);
    }
  }

  collides(rect: Rect): boolean {
    for (const key of this.keys(rect)) {
      for (const other of this.buckets.get(key) ?? []) {
        if (rect.left < other.right && other.left < rect.right && rect.top < other.bottom && other.top < rect.bottom) return true;
      }
    }
    return false;
  }

  private keys(rect: Rect): string[] {
    const keys: string[] = [];
    for (let column = Math.floor(rect.left / BUCKET); column <= Math.floor(rect.right / BUCKET); column++) {
      for (let row = Math.floor(rect.top / BUCKET); row <= Math.floor(rect.bottom / BUCKET); row++) keys.push(`${column}:${row}`);
    }
    return keys;
  }
}

const around = (x: number, y: number, width: number, height: number, margin: number): Rect => ({
  left: x - width / 2 - margin,
  right: x + width / 2 + margin,
  top: y - height / 2 - margin,
  bottom: y + height / 2 + margin,
});

export function layoutLabels(candidates: readonly LabelCandidate[], options: LabelLayoutOptions = DEFAULT_LAYOUT_OPTIONS): LabelLayout {
  const ordered = [...candidates].sort(
    (a, b) => Number(b.pinned) - Number(a.pinned) || b.priority - a.priority || a.id.localeCompare(b.id),
  );
  const index = new RectIndex();
  const shown = new Set<string>();
  const hidden: LabelCandidate[] = [];

  for (const candidate of ordered) {
    const rect = around(candidate.x, candidate.y, candidate.width, candidate.height, MARGIN * options.spacing);
    if (candidate.pinned || (candidate.legible && !index.collides(rect))) {
      index.add(rect);
      shown.add(candidate.id);
    } else {
      hidden.push(candidate);
    }
  }

  const global = commonPrefix(candidates.map((candidate) => segmentsOf(candidate.path)));
  return { shown, areas: options.areaLabels ? areaLabels(hidden, global, index, options) : [] };
}

function areaLabels(
  hidden: readonly LabelCandidate[],
  global: readonly string[],
  index: RectIndex,
  options: LabelLayoutOptions,
): AreaLabel[] {
  const zones = new Map<string, LabelCandidate[]>();
  for (const candidate of hidden) {
    const key = `${Math.floor(candidate.x / options.areaCell)}:${Math.floor(candidate.y / options.areaCell)}`;
    const zone = zones.get(key);
    if (zone) zone.push(candidate);
    else zones.set(key, [candidate]);
  }

  const areas: AreaLabel[] = [];
  const crowded = [...zones.values()].filter((zone) => zone.length >= options.minArea).sort((a, b) => b.length - a.length);
  const names = nameAreas(crowded, global);
  for (const [position, members] of crowded.entries()) {
    const x = mean(members.map((member) => member.x));
    const y = mean(members.map((member) => member.y));
    const text = `${names[position]} (${members.length})`;
    const height = options.areaWorldHeight * mean(members.map((member) => member.pxPerWorld));
    if (height < options.minAreaPx) continue;
    const margin = MARGIN * options.spacing;
    const width = areaWidth(text, height);
    const free = AREA_SHIFTS.map((shift) => shift * (height + 2 * margin)).find(
      (dy) => !index.collides(around(x, y + dy, width, height, margin)),
    );
    if (free === undefined) continue;
    index.add(around(x, y + free, width, height, margin));
    areas.push({
      height,
      dy: free,
      text,
      members: members.length,
      x,
      y,
      world: {
        x: mean(members.map((member) => member.world.x)),
        y: mean(members.map((member) => member.world.y)),
        z: mean(members.map((member) => member.world.z)),
      },
    });
  }
  return areas;
}

const segmentsOf = (path: string): string[] => path.split('.').filter(Boolean);

const MAX_HEAD_DEPTH = 8;
const LISTED_BRANCHES = 3;

/**
 * Names every area. The package all the visible labels share says nothing, so it is left out; when
 * two areas end up with the same name, the one with more of its package is kept for both.
 */
function nameAreas(areas: readonly (readonly LabelCandidate[])[], global: readonly string[]): string[] {
  const depths = areas.map(() => 2);
  let names = areas.map((members, position) => describeArea(members, global, depths[position]));
  for (let round = MAX_HEAD_DEPTH; round > 0; round--) {
    const clashing = names.flatMap((name, position) => (names.indexOf(name) !== names.lastIndexOf(name) ? [position] : []));
    if (clashing.length === 0) break;
    for (const position of clashing) depths[position] += 1;
    names = areas.map((members, position) => describeArea(members, global, depths[position]));
  }
  return names;
}

/**
 * What the nodes of an area have in common: the end of the package they share (`ui.catalog`, not
 * `apps.viz.src.app.ui.catalog`), then the branches below it that they spread over. Without a common
 * package, their main names.
 */
export function describeArea(members: readonly LabelCandidate[], global: readonly string[] = [], headDepth = 2): string {
  const paths = members.map((member) => segmentsOf(member.path));
  const prefix = commonPrefix(paths);
  const own = prefix.slice(global.length);
  const available = own.length > 0 ? own : prefix.slice(-1);
  // without a package of their own, the end of the shared one is already named by the parent
  const wanted = own.length > 0 ? headDepth : headDepth - 1;
  const head = wanted <= available.length ? available.slice(-wanted) : prefix.slice(-wanted);

  if (head.length === 0) {
    const names = [...members]
      .sort((a, b) => b.priority - a.priority || a.id.localeCompare(b.id))
      .map((member) => member.name)
      .filter((name, position, all) => all.indexOf(name) === position);
    return names.slice(0, LISTED_NAMES).join(' · ');
  }

  const branches = new Map<string, number>();
  for (const path of paths) {
    const next = path[prefix.length];
    if (next !== undefined) branches.set(next, (branches.get(next) ?? 0) + 1);
  }
  const ranked = [...branches].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([name]) => name);
  const listed = ranked.slice(0, LISTED_BRANCHES).join(' · ');
  const more = ranked.length > LISTED_BRANCHES ? '…' : '';
  return ranked.length > 0 ? `${head.join('.')} › ${listed}${more}` : head.join('.');
}

function commonPrefix(paths: readonly string[][]): string[] {
  const [first, ...others] = paths;
  if (!first) return [];
  let length = first.length;
  for (const path of others) {
    let shared = 0;
    while (shared < length && shared < path.length && path[shared] === first[shared]) shared++;
    length = shared;
  }
  return first.slice(0, length);
}

const mean = (values: readonly number[]): number => values.reduce((sum, value) => sum + value, 0) / values.length;
