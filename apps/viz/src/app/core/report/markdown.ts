import type { ReportModel } from './report-model';

const weight = (value: number): string => value.toFixed(2);
/** A cell of a table: a `|` would cut it. */
const cell = (text: string): string => text.replaceAll('|', '\\|').replaceAll('\n', ' ');
const code = (text: string): string => (text === '-' ? '-' : `\`${cell(text)}\``);

function table(headers: readonly string[], rows: readonly (readonly string[])[]): string {
  if (rows.length === 0) return '_none_\n';
  return [`| ${headers.join(' | ')} |`, `| ${headers.map(() => '---').join(' | ')} |`, ...rows.map((row) => `| ${row.join(' | ')} |`)].join('\n') + '\n';
}

/**
 * The report as markdown: tables and short lines, to be read in the viewer and pasted as it is into a prompt asking an
 * agent to fix the design.
 */
export function toMarkdown(model: ReportModel): string {
  const { header } = model;
  const out: string[] = [];
  out.push('# Design problems report', '');
  out.push(`- **Project**: ${header.project}${header.revision ? ` (revision ${header.revision})` : ''}`);
  out.push(`- **Parsed**: ${header.parsed}${header.languages.length > 0 ? ` · ${header.languages.join(', ')}` : ''}`);
  out.push(`- **Audited**: ${header.audited.nodes} nodes, ${header.audited.links} uses · notions: ${header.notions.join(', ')}`);
  out.push(`- **Findings shown**: ${model.shown} of ${model.total}`);
  out.push('- **Weight**: 0.00 (correct) to 1.00 (a problem); low < 0.25 ≤ medium < 0.50 ≤ high < 0.75 ≤ critical', '');

  out.push('## Severity', '', table(['level', 'findings'], model.severity.map((row) => [row.level, String(row.count)])));
  out.push(
    '## Rules (heaviest first)',
    '',
    table(
      ['code', 'notion', 'rule', 'findings', 'worst'],
      model.rules.map((rule) => [rule.code, rule.notion, cell(rule.title), rule.shown === rule.count ? String(rule.count) : `${rule.shown} of ${rule.count}`, weight(rule.worst)]),
    ),
  );
  out.push(
    '## Top nodes',
    '',
    table(
      ['#', 'weight', 'node', 'where', 'used by', 'uses', 'codes'],
      model.nodes.map((row) => [String(row.rank), weight(row.weight), code(row.label), code(row.where), String(row.usedBy ?? 0), String(row.uses ?? 0), row.codes.join(' ')]),
    ),
  );
  out.push('## Top links', '', table(['#', 'weight', 'link', 'where', 'codes'], model.links.map((row) => [String(row.rank), weight(row.weight), code(row.label), code(row.where), row.codes.join(' ')])));
  out.push(
    '## Hotspot files',
    '',
    table(
      ['file', 'subjects', 'total', 'worst', 'codes'],
      model.files.map((row) => [code(row.file), String(row.subjects), weight(row.total), weight(row.worst), row.codes.join(' ')]),
    ),
  );

  for (const { rule, findings, more } of model.sections) {
    out.push(`## ${rule.code} · ${rule.title}`, '', `_${rule.notion}, ${rule.count} findings_`, '', `- **Why**: ${rule.why}`, `- **Weight**: ${rule.weight}`, '');
    out.push(table(['weight', 'level', 'subject', 'where', 'finding'], findings.map((row) => [weight(row.weight), row.level, code(row.subject), code(row.where), cell(row.message)])));
    if (more > 0) out.push(`… and ${more} more`, '');
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n';
}
