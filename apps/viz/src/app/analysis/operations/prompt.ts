import type { ReportModel } from './report-model';

/** How many of the nodes taking part in a finding are named, so the prompt stays short. */
const INVOLVED_SHOWN = 3;

const oneLine = (text: string): string => text.replaceAll('\r', ' ').replaceAll('\n', ' ').trim();
const weight = (value: number): string => value.toFixed(2);

/**
 * A short prompt with the problems only: one line per finding, grouped by rule with the fix the rule suggests. The
 * rankings, glossary and long explanations of the full report are left out, so an agent gets the list without noise.
 */
export function toPrompt(model: ReportModel): string {
  const { header } = model;
  const lines: string[] = [];
  const project = `${header.project}${header.revision ? ` (revision ${header.revision})` : ''}`;
  lines.push(`Fix the design problems of ${project}. Keep changes minimal and behaviour unchanged.`);
  lines.push(`${model.shown} findings${header.languages.length > 0 ? ` · ${header.languages.join(', ')}` : ''} · audited ${header.audited.nodes} nodes and ${header.audited.links} uses.`);

  for (const { rule, findings, more } of model.sections) {
    lines.push('', `## ${rule.code} — ${rule.title} (${rule.count} findings)`);
    if (rule.fix) lines.push(`Fix: ${oneLine(rule.fix)}`);
    for (const row of findings) {
      const where = row.where === '-' ? '' : ` · ${row.where}`;
      const withNodes = row.involves.slice(0, INVOLVED_SHOWN).map((involved) => `${involved.label} (${involved.role})`).join(', ');
      const others = row.involves.length > INVOLVED_SHOWN ? ` +${row.involves.length - INVOLVED_SHOWN}` : '';
      lines.push(`- ${weight(row.weight)} ${row.level}: ${row.subject}${where} — ${oneLine(row.message)}${withNodes ? ` · with ${withNodes}${others}` : ''}`);
    }
    if (more > 0) lines.push(`… and ${more} more`);
  }
  return lines.join('\n').trimEnd() + '\n';
}
