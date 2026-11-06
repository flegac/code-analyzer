/** The zones of the window the panels are docked in. */
export type ZoneId = 'left' | 'right' | 'bottom';

export const ZONES: readonly ZoneId[] = ['left', 'right', 'bottom'];

export type PanelId = 'catalog' | 'browser' | 'layouts' | 'filter' | 'style' | 'code' | 'clusters' | 'details' | 'view' | 'config' | 'legend' | 'nodes' | 'problems';

export interface PanelInfo {
  id: PanelId;
  title: string;
  /** The zone it opens in until it is moved. */
  home: ZoneId;
}

export const PANELS: readonly PanelInfo[] = [
  { id: 'catalog', title: 'Catalogue', home: 'left' },
  { id: 'browser', title: 'Files', home: 'left' },
  { id: 'layouts', title: 'Placement', home: 'left' },
  { id: 'filter', title: 'Filter', home: 'left' },
  { id: 'style', title: 'Style', home: 'left' },
  { id: 'code', title: 'Code', home: 'bottom' },
  { id: 'clusters', title: 'Clusters', home: 'right' },
  { id: 'details', title: 'Node', home: 'bottom' },
  { id: 'view', title: 'View', home: 'right' },
  { id: 'config', title: 'Configuration', home: 'right' },
  { id: 'legend', title: 'Legend', home: 'right' },
  { id: 'nodes', title: 'Nodes', home: 'bottom' },
  { id: 'problems', title: 'Problems', home: 'bottom' },
];

export interface Zone {
  /** The panels open in the zone, in tab order. */
  panels: PanelId[];
  active: PanelId | null;
  /** Width of a side zone, height of the bottom one, in pixels. */
  size: number;
}

export interface DockState {
  zones: Record<ZoneId, Zone>;
  /** Where each panel opens: the zone it was last in. */
  homes: Record<PanelId, ZoneId>;
}

export const MIN_SIZE = 160;

const homes = (): Record<PanelId, ZoneId> => Object.fromEntries(PANELS.map((panel) => [panel.id, panel.home])) as Record<PanelId, ZoneId>;

export function initialDock(): DockState {
  return {
    zones: {
      left: { panels: ['browser'], active: 'browser', size: 300 },
      right: { panels: ['clusters', 'config', 'legend', 'view'], active: 'clusters', size: 340 },
      bottom: { panels: [], active: null, size: 300 },
    },
    homes: homes(),
  };
}

export const zoneOf = (state: DockState, panel: PanelId): ZoneId | null => ZONES.find((zone) => state.zones[zone].panels.includes(panel)) ?? null;

/** Whether the panel is the one its zone shows. */
export const isShown = (state: DockState, panel: PanelId): boolean => ZONES.some((zone) => state.zones[zone].active === panel);

const withZone = (state: DockState, id: ZoneId, zone: Zone): DockState => ({ ...state, zones: { ...state.zones, [id]: zone } });

/** Opens the panel in its zone, as the tab on show. */
export function show(state: DockState, panel: PanelId): DockState {
  const current = zoneOf(state, panel);
  if (current) return withZone(state, current, { ...state.zones[current], active: panel });
  const id = state.homes[panel];
  const zone = state.zones[id];
  return withZone(state, id, { ...zone, panels: [...zone.panels, panel], active: panel });
}

/** Adds the panel to its zone as a tab behind the others; a zone with nothing on show shows it. */
function addBehind(state: DockState, panel: PanelId): DockState {
  if (zoneOf(state, panel)) return state;
  const id = state.homes[panel];
  const zone = state.zones[id];
  return withZone(state, id, { ...zone, panels: [...zone.panels, panel], active: zone.active ?? panel });
}

/** Opens panels that go together as tabs of their zones: the first is put forward unless one of them already is. */
export function openGroup(state: DockState, group: readonly PanelId[]): DockState {
  const [first, ...others] = group;
  const forward = group.some((panel) => isShown(state, panel)) ? state : show(state, first);
  return [first, ...others].reduce(addBehind, forward);
}

/** Closes the panel; the zone shows the tab next to it. */
export function hide(state: DockState, panel: PanelId): DockState {
  const id = zoneOf(state, panel);
  if (!id) return state;
  const zone = state.zones[id];
  const index = zone.panels.indexOf(panel);
  const panels = zone.panels.filter((other) => other !== panel);
  const active = zone.active === panel ? (panels[Math.min(index, panels.length - 1)] ?? null) : zone.active;
  return withZone(state, id, { ...zone, panels, active });
}

/** What a button of the panel does: shows it, or closes it when it is already the one shown. */
export const toggle = (state: DockState, panel: PanelId): DockState => (isShown(state, panel) ? hide(state, panel) : show(state, panel));

/** Moves the panel to a zone, before the tab at `index` (at the end by default); it becomes the one shown there. */
export function move(state: DockState, panel: PanelId, target: ZoneId, index?: number): DockState {
  const opened = zoneOf(state, panel) !== null;
  const without = hide(state, panel);
  const zone = without.zones[target];
  const at = Math.min(Math.max(index ?? zone.panels.length, 0), zone.panels.length);
  const panels = [...zone.panels.slice(0, at), panel, ...zone.panels.slice(at)];
  const moved = withZone({ ...without, homes: { ...without.homes, [panel]: target } }, target, { ...zone, panels, active: panel });
  // a panel that was closed stays closed: only its home changes
  return opened ? moved : { ...without, homes: moved.homes };
}

export function activate(state: DockState, zone: ZoneId, panel: PanelId): DockState {
  return state.zones[zone].panels.includes(panel) ? withZone(state, zone, { ...state.zones[zone], active: panel }) : state;
}

export function resize(state: DockState, zone: ZoneId, size: number): DockState {
  return withZone(state, zone, { ...state.zones[zone], size: Math.max(MIN_SIZE, Math.round(size)) });
}

/** A saved state, checked: unknown panels and zones are dropped, and a panel is never in two places. */
export function restore(saved: unknown): DockState {
  const fresh = initialDock();
  if (typeof saved !== 'object' || saved === null) return fresh;
  const { zones, homes: savedHomes } = saved as Partial<Record<'zones' | 'homes', Record<string, unknown>>>;
  const known = new Set<string>(PANELS.map((panel) => panel.id));
  const placed = new Set<string>();
  const result = initialDock();
  for (const id of ZONES) {
    const zone = zones?.[id] as Partial<Zone> | undefined;
    const panels: PanelId[] = [];
    for (const panel of Array.isArray(zone?.panels) ? zone.panels : []) {
      if (typeof panel !== 'string' || !known.has(panel) || placed.has(panel)) continue;
      placed.add(panel);
      panels.push(panel as PanelId);
    }
    const active = zone?.active && panels.includes(zone.active) ? zone.active : (panels[0] ?? null);
    const size = typeof zone?.size === 'number' && Number.isFinite(zone.size) ? Math.max(MIN_SIZE, zone.size) : fresh.zones[id].size;
    result.zones[id] = { panels, active, size };
  }
  for (const panel of PANELS) {
    const home = savedHomes?.[panel.id];
    if (typeof home === 'string' && (ZONES as readonly string[]).includes(home)) result.homes[panel.id] = home as ZoneId;
  }
  return result;
}
