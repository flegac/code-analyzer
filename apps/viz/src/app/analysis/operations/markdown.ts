import type { ReportModel } from './report-model';

/** Nodes listed under a finding. */
const INVOLVED_SHOWN = 12;

const GLOSSARY: readonly (readonly [string, string])[] = [
  ['Node', 'A folder (package), a file (module), a type (class, interface, enum), a field, variable or constant (data), or a function or method (operation). Written as its id; `where` is the file and the lines.'],
  ['Use', 'A call, a read or a write between two nodes, found by the parser. Links guessed from a name alone are not audited.'],
  ['Import', 'A file importing another one. A folder and what it holds are never counted as importing one another.'],
  ['Subject', 'What a finding is about: a node, or a link between two nodes. The nodes listed under it are the others that take part in the problem, with their part.'],
  ['Weight', 'From 0.00 (correct) to 1.00 (a problem). The weights of one subject add up without passing 1: two of 0.5 make 0.75.'],
  ['Level', 'low below 0.25, medium below 0.50, high below 0.75, critical above.'],
  ['Lens', 'A way of reading the code with its own rules: hierarchy (ARC, the architecture), data-oriented (DOP, data and who writes it) and dead code (DEAD, what nothing reaches) and, for a data model, Data Vault (DV, the design of the vault).'],
  ['Audited code', 'Libraries and tests (test folders, spec files) are left out.'],
];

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
  out.push(`- **Audited**: ${header.audited.nodes} nodes, ${header.audited.links} uses · lenses: ${header.lenses.join(', ')}`);
  out.push(`- **Findings shown**: ${model.shown} of ${model.total}`);
  out.push('- **Weight**: 0.00 (correct) to 1.00 (a problem); low < 0.25 ≤ medium < 0.50 ≤ high < 0.75 ≤ critical', '');

  out.push('## Severity', '', table(['level', 'findings'], model.severity.map((row) => [row.level, String(row.count)])));
  out.push(
    '## Rules (heaviest first)',
    '',
    table(
      ['code', 'lens', 'rule', 'findings', 'worst'],
      model.rules.map((rule) => [rule.code, rule.lens, cell(rule.title), rule.shown === rule.count ? String(rule.count) : `${rule.shown} of ${rule.count}`, weight(rule.worst)]),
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
    out.push(`## ${rule.code} · ${rule.title}`, '', `_${rule.lens}, ${rule.count} findings_`, '');
    out.push(`- **Detects**: ${rule.summary}`, `- **Why**: ${rule.why}`, `- **Weight**: ${rule.weight}`, `- **Fix**: ${rule.fix}`, `- **Leave it when**: ${rule.ignore}`, '');
    findings.forEach((row, index) => {
      out.push(`${index + 1}. **${weight(row.weight)} ${row.level}** · ${code(row.subject)} (${row.kind}) · ${code(row.where)}`, `   ${cell(row.message)}`);
      for (const involved of row.involves.slice(0, INVOLVED_SHOWN)) out.push(`   - ${code(involved.label)} (${involved.kind}) ${code(involved.where)} · ${cell(involved.role)}`);
      if (row.involves.length > INVOLVED_SHOWN) out.push(`   - … and ${row.involves.length - INVOLVED_SHOWN} more`);
    });
    if (more > 0) out.push('', `… and ${more} more`);
    out.push('');
  }
  out.push('## Glossary', '', ...GLOSSARY.map(([term, meaning]) => `- **${term}**: ${meaning}`), '');
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n';
}
