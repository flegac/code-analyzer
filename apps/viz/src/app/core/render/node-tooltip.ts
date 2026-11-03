import type { NodeVerdict } from '../problems/report';
import { problemColor } from '../problems/problem-color';

export interface TooltipInput {
  id: string;
  info: Readonly<Record<string, unknown>>;
  /** Nodes using this one, and nodes it uses, along the relations. */
  users: number;
  used: number;
  /** The colour of the kind of node. */
  accent: string;
  /** What is wrong with it, when the design problems are shown. */
  problems?: NodeVerdict;
}

interface Row {
  label: string;
  value: string;
}

const MAX_OTHER_ROWS = 8;
/** Values the tooltip shows in its own way, or not at all. */
const HANDLED = new Set(['kind', 'name', 'category', 'role', 'cluster', 'group', 'project', 'file', 'lines', 'library', 'libraryKind', 'origin', 'fanIn', 'fanOut', 'uses', 'hub', 'problem', 'members', 'collapsed', 'labelled', 'radius', 'placed']);

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
const escape = (text: string): string => text.replace(/[&<>"]/g, (char) => ESCAPES[char]);

const isShown = (value: unknown): value is string | number | boolean => typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';
const asText = (value: unknown): string => (typeof value === 'number' ? Number(value.toFixed(2)).toLocaleString('en') : String(value));
const humanise = (key: string): string => key.replace(/[._-]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().replace(/^./, (first) => first.toUpperCase());

/** The last part of an id: `a.b.c::Class/member` is `member`. */
export function shortName(id: string): string {
  const afterFile = id.includes('::') ? id.slice(id.indexOf('::') + 2) : id;
  return afterFile.split('/').pop()?.split('.').pop() || id;
}

function rows(input: TooltipInput): { usage: Row[]; place: Row[]; other: Row[] } {
  const { info } = input;
  const row = (label: string, key: string, format: (value: string | number | boolean) => string = asText): Row[] => {
    const value = info[key];
    return isShown(value) && value !== '' ? [{ label, value: format(value) }] : [];
  };
  const flag = (key: string): Row[] => (isShown(info[key]) && info[key] !== '' && info[key] !== false ? [{ label: humanise(key), value: asText(info[key]) }] : []);

  const usage = [
    ...(input.users > 0 || input.used > 0 ? [{ label: 'Used by', value: `${input.users}` }, { label: 'Uses', value: `${input.used}` }] : []),
    ...row('Occurrences', 'uses'),
    ...flag('hub'),
    ...flag('problem'),
    ...(info['collapsed'] === true && typeof info['members'] === 'number' ? [{ label: 'Holds', value: `${asText(info['members'])} nodes` }] : []),
  ];
  const place = [
    ...row('Cluster', 'cluster'),
    ...row('Project', 'project'),
    ...row('File', 'file'),
    ...row('Lines', 'lines'),
    ...row('Library', 'library'),
    ...row('Origin', 'origin'),
  ];
  const other = Object.entries(info)
    .filter(([key, value]) => !HANDLED.has(key) && !key.startsWith('_') && !key.includes('.') && isShown(value) && value !== '')
    .slice(0, MAX_OTHER_ROWS)
    .map(([key, value]) => ({ label: humanise(key), value: asText(value) }));
  return { usage, place, other };
}

const section = (title: string, list: readonly Row[]): string =>
  list.length === 0
    ? ''
    : `<div style="margin-top:6px"><div style="font-size:10px;letter-spacing:.06em;text-transform:uppercase;opacity:.55">${title}</div>` +
      list.map(({ label, value }) => `<div style="display:flex;justify-content:space-between;gap:14px"><span style="opacity:.75">${escape(label)}</span><span style="text-align:right;word-break:break-all">${escape(value)}</span></div>`).join('') +
      '</div>';

const problemSection = (verdict: NodeVerdict | undefined): string =>
  verdict === undefined
    ? ''
    : `<div style="margin-top:6px"><div style="font-size:10px;letter-spacing:.06em;text-transform:uppercase;opacity:.55">Design problems</div>` +
      `<div style="display:flex;align-items:center;gap:6px"><span style="width:10px;height:10px;border-radius:50%;background:${problemColor(verdict.weight)}"></span><strong>${verdict.weight.toFixed(2)}</strong><span style="opacity:.6">0 correct · 1 problem</span></div>` +
      verdict.findings.slice(0, 4).map((finding) => `<div style="display:flex;justify-content:space-between;gap:14px"><span style="opacity:.75">${escape(finding.title)}: ${escape(finding.message)}</span><span>${finding.weight.toFixed(2)}</span></div>`).join('') +
      '</div>';

/** A readable card for a node: its name and kind, then what it is used by, where it stands, and what else is known. */
export function nodeTooltipHtml(input: TooltipInput): string {
  const kind = typeof input.info['kind'] === 'string' ? input.info['kind'] : '';
  const { usage, place, other } = rows(input);
  const path = input.id.slice(0, Math.max(0, input.id.length - shortName(input.id).length)).replace(/[:/.]+$/, '');
  return (
    `<div style="min-width:200px;max-width:340px;padding:8px 10px;border-radius:6px;border-left:4px solid ${escape(input.accent)};background:rgba(20,22,28,.94);color:#e8ecf4;font:12px/1.45 system-ui,sans-serif;box-shadow:0 4px 14px rgba(0,0,0,.45)">` +
    `<div style="display:flex;align-items:baseline;gap:8px"><strong style="font-size:13px;word-break:break-all">${escape(shortName(input.id))}</strong>` +
    (kind ? `<span style="font-size:10px;padding:1px 6px;border-radius:8px;background:${escape(input.accent)};color:#14161c">${escape(kind)}</span>` : '') +
    '</div>' +
    (path ? `<div style="opacity:.55;font-size:11px;word-break:break-all">${escape(path)}</div>` : '') +
    problemSection(input.problems) +
    section('Usage', usage) +
    section('Where', place) +
    section('Other', other) +
    '</div>'
  );
}
