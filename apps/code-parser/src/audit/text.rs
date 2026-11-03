//! The plain-text form of the audits of a graph: what is wrong with the project, heaviest first, in tables of lines that
//! can be pasted as they are into a prompt. It only reads `Report`s: nothing here measures anything.

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::fmt::Write;

use super::{Finding, Level, Report, Subject, combined};
use crate::graph::{CodeGraph, EdgeKind, Node};

/// How much of each list the text holds.
#[derive(Debug, Clone, Copy)]
pub struct TextOptions {
    /// Subjects (nodes and links) in the ranking, and files in the hotspots.
    pub top: usize,
    /// Findings listed under each rule.
    pub per_rule: usize,
}

impl Default for TextOptions {
    fn default() -> Self {
        Self {
            top: 25,
            per_rule: 8,
        }
    }
}

/// A node or a link, with everything the audits found about it.
struct Hit {
    kind: &'static str,
    label: String,
    /// The node whose place in the code stands for the subject.
    anchor: String,
    weights: Vec<f64>,
    codes: BTreeSet<String>,
}

impl Hit {
    fn weight(&self) -> f64 {
        combined(self.weights.iter().copied())
    }
}

/// The report of the audits (one per notion) of `graph`, as plain text.
pub fn text_report(graph: &CodeGraph, reports: &[Report], options: TextOptions) -> String {
    let nodes: HashMap<&str, &Node> = graph
        .nodes
        .iter()
        .map(|node| (node.id.as_str(), node))
        .collect();
    let place = |id: &str| -> String {
        match nodes.get(id).and_then(|node| node.loc.as_ref()) {
            Some(loc) if loc.end_line > loc.line => {
                format!("{}:{}-{}", loc.file, loc.line, loc.end_line)
            }
            Some(loc) => format!("{}:{}", loc.file, loc.line),
            None => "-".to_owned(),
        }
    };
    let file_of = |id: &str| {
        nodes
            .get(id)
            .and_then(|node| node.loc.as_ref())
            .map(|loc| loc.file.clone())
    };

    let findings: Vec<(&Report, &Finding)> = reports
        .iter()
        .flat_map(|report| report.findings.iter().map(move |finding| (report, finding)))
        .collect();
    let subjects = subjects_of(&findings);
    let mut out = String::new();

    let notions: Vec<&str> = reports.iter().map(|report| report.notion.id()).collect();
    let languages = graph.meta.languages.join(", ");
    let _ = writeln!(out, "DESIGN PROBLEMS REPORT");
    let _ = writeln!(out, "project: {}", graph.meta.name);
    if let Some(revision) = &graph.meta.revision {
        let _ = writeln!(out, "revision: {revision}");
    }
    let _ = writeln!(out, "parsed: {}", graph.meta.generated_at);
    if !languages.is_empty() {
        let _ = writeln!(out, "languages: {languages}");
    }
    let audited = reports
        .first()
        .map(|report| (report.summary.nodes, report.summary.links));
    if let Some((nodes, links)) = audited {
        let _ = writeln!(out, "audited: {nodes} nodes, {links} uses");
    }
    let _ = writeln!(out, "notions: {}", notions.join(", "));
    let _ = writeln!(
        out,
        "weight: 0.00 (correct) to 1.00 (a problem); levels: low < 0.25 <= medium < 0.50 <= high < 0.75 <= critical"
    );
    let _ = writeln!(out, "findings: {}", findings.len());

    section(&mut out, "SEVERITY");
    let mut by_level: BTreeMap<Level, usize> = BTreeMap::new();
    for (_, finding) in &findings {
        *by_level.entry(finding.level).or_insert(0) += 1;
    }
    let rows: Vec<Vec<String>> = [Level::Critical, Level::High, Level::Medium, Level::Low]
        .into_iter()
        .map(|level| {
            vec![
                level_name(level).to_owned(),
                by_level.get(&level).copied().unwrap_or(0).to_string(),
            ]
        })
        .collect();
    out.push_str(&table(&["level", "findings"], &rows));

    section(&mut out, "RULES (heaviest first)");
    let mut rules: Vec<RuleLine> = reports
        .iter()
        .flat_map(|report| {
            report.rules.iter().map(move |rule| {
                let mine: Vec<&Finding> = report
                    .findings
                    .iter()
                    .filter(|finding| finding.code == rule.code)
                    .collect();
                RuleLine {
                    code: rule.code.clone(),
                    notion: report.notion.id(),
                    title: rule.title.clone(),
                    why: rule.why.clone(),
                    weight: rule.weight.clone(),
                    count: mine.len(),
                    worst: mine
                        .iter()
                        .map(|finding| finding.weight)
                        .fold(0.0, f64::max),
                }
            })
        })
        .filter(|rule| rule.count > 0)
        .collect();
    rules.sort_by(|a, b| {
        b.worst
            .total_cmp(&a.worst)
            .then(b.count.cmp(&a.count))
            .then_with(|| a.code.cmp(&b.code))
    });
    let rows: Vec<Vec<String>> = rules
        .iter()
        .map(|rule| {
            vec![
                rule.code.clone(),
                rule.notion.to_owned(),
                rule.title.clone(),
                rule.count.to_string(),
                format!("{:.2}", rule.worst),
            ]
        })
        .collect();
    out.push_str(&table(
        &["code", "notion", "rule", "findings", "worst"],
        &rows,
    ));

    // how many nodes use each node, and how many it uses: the context of a weight
    let mut users: HashMap<&str, usize> = HashMap::new();
    let mut used: HashMap<&str, usize> = HashMap::new();
    for edge in graph
        .edges
        .iter()
        .filter(|edge| edge.kind != EdgeKind::Contains)
    {
        *used.entry(edge.source.as_str()).or_insert(0) += 1;
        *users.entry(edge.target.as_str()).or_insert(0) += 1;
    }
    let mut ranked: Vec<&Hit> = subjects.values().collect();
    ranked.sort_by(|a, b| {
        b.weight()
            .total_cmp(&a.weight())
            .then_with(|| a.label.cmp(&b.label))
    });
    for (kind, title) in [("node", "TOP NODES"), ("link", "TOP LINKS")] {
        section(
            &mut out,
            &format!("{title} (the most weight, {} at most)", options.top),
        );
        let rows: Vec<Vec<String>> = ranked
            .iter()
            .filter(|hit| hit.kind == kind)
            .take(options.top)
            .enumerate()
            .map(|(rank, hit)| {
                let mut row = vec![
                    (rank + 1).to_string(),
                    format!("{:.2}", hit.weight()),
                    hit.label.clone(),
                    place(&hit.anchor),
                ];
                if kind == "node" {
                    row.push(
                        users
                            .get(hit.anchor.as_str())
                            .copied()
                            .unwrap_or(0)
                            .to_string(),
                    );
                    row.push(
                        used.get(hit.anchor.as_str())
                            .copied()
                            .unwrap_or(0)
                            .to_string(),
                    );
                }
                row.push(hit.codes.iter().cloned().collect::<Vec<_>>().join(" "));
                row
            })
            .collect();
        let headers: &[&str] = if kind == "node" {
            &["#", "weight", "node", "where", "used by", "uses", "codes"]
        } else {
            &["#", "weight", "link", "where", "codes"]
        };
        out.push_str(&table(headers, &rows));
    }

    section(
        &mut out,
        &format!(
            "HOTSPOT FILES (files with the most weight, {} at most)",
            options.top
        ),
    );
    let mut files: BTreeMap<String, (usize, f64, f64, BTreeSet<String>)> = BTreeMap::new();
    for subject in subjects.values() {
        let Some(file) = file_of(&subject.anchor) else {
            continue;
        };
        let weight = subject.weight();
        let entry = files.entry(file).or_default();
        entry.0 += 1;
        entry.1 += weight;
        entry.2 = entry.2.max(weight);
        entry.3.extend(subject.codes.iter().cloned());
    }
    let mut hot: Vec<(&String, &(usize, f64, f64, BTreeSet<String>))> = files.iter().collect();
    hot.sort_by(|a, b| b.1.1.total_cmp(&a.1.1).then_with(|| a.0.cmp(b.0)));
    let rows: Vec<Vec<String>> = hot
        .iter()
        .take(options.top)
        .map(|(file, (count, total, worst, codes))| {
            vec![
                (*file).clone(),
                count.to_string(),
                format!("{total:.2}"),
                format!("{worst:.2}"),
                codes.iter().cloned().collect::<Vec<_>>().join(" "),
            ]
        })
        .collect();
    out.push_str(&table(
        &["file", "subjects", "total", "worst", "codes"],
        &rows,
    ));

    for rule in &rules {
        let mut mine: Vec<&Finding> = findings
            .iter()
            .filter(|(_, finding)| finding.code == rule.code)
            .map(|(_, finding)| *finding)
            .collect();
        mine.sort_by(|a, b| b.weight.total_cmp(&a.weight));
        section(
            &mut out,
            &format!(
                "RULE {} {} ({}, {} findings)",
                rule.code, rule.title, rule.notion, rule.count
            ),
        );
        let _ = writeln!(out, "why: {}", rule.why);
        let _ = writeln!(out, "weight: {}", rule.weight);
        let rows: Vec<Vec<String>> = mine
            .iter()
            .take(options.per_rule)
            .map(|finding| {
                let (label, anchor) = describe(&finding.subject);
                vec![
                    format!("{:.2}", finding.weight),
                    level_name(finding.level).to_owned(),
                    label,
                    place(&anchor),
                    one_line(&finding.message),
                ]
            })
            .collect();
        out.push_str(&table(
            &["weight", "level", "subject", "where", "finding"],
            &rows,
        ));
        if mine.len() > options.per_rule {
            let _ = writeln!(out, "... and {} more", mine.len() - options.per_rule);
        }
    }
    out
}

struct RuleLine {
    code: String,
    notion: &'static str,
    title: String,
    why: String,
    weight: String,
    count: usize,
    worst: f64,
}

fn subjects_of(findings: &[(&Report, &Finding)]) -> BTreeMap<String, Hit> {
    let mut found: BTreeMap<String, Hit> = BTreeMap::new();
    for (_, finding) in findings {
        let (label, anchor) = describe(&finding.subject);
        let kind = match finding.subject {
            Subject::Node { .. } => "node",
            Subject::Link { .. } => "link",
        };
        let entry = found
            .entry(format!("{kind}\u{0}{label}"))
            .or_insert_with(|| Hit {
                kind,
                label,
                anchor,
                weights: Vec::new(),
                codes: BTreeSet::new(),
            });
        entry.weights.push(finding.weight);
        entry.codes.insert(finding.code.clone());
    }
    found
}

/// The words for a subject, and the node whose place in the code stands for it (a link: its source).
fn describe(subject: &Subject) -> (String, String) {
    match subject {
        Subject::Node { id } => (id.clone(), id.clone()),
        Subject::Link {
            source,
            target,
            edge,
        } => (format!("{source} -> {target} ({edge})"), source.clone()),
    }
}

fn level_name(level: Level) -> &'static str {
    match level {
        Level::Low => "low",
        Level::Medium => "medium",
        Level::High => "high",
        Level::Critical => "critical",
    }
}

fn one_line(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn section(out: &mut String, title: &str) {
    let _ = write!(out, "\n{title}\n");
}

/// Rows of cells aligned in columns, separated by ` | `, under a header; no cell is cut.
fn table(headers: &[&str], rows: &[Vec<String>]) -> String {
    if rows.is_empty() {
        return "(none)\n".to_owned();
    }
    let widths: Vec<usize> = (0..headers.len())
        .map(|column| {
            rows.iter()
                .map(|row| row[column].chars().count())
                .chain([headers[column].chars().count()])
                .max()
                .unwrap_or(0)
        })
        .collect();
    let line = |cells: Vec<&str>| -> String {
        let padded: Vec<String> = cells
            .iter()
            .enumerate()
            .map(|(column, cell)| format!("{cell:<width$}", width = widths[column]))
            .collect();
        format!("{}\n", padded.join(" | ").trim_end())
    };
    let mut out = line(headers.to_vec());
    out.push_str(
        &widths
            .iter()
            .map(|width| "-".repeat(*width))
            .collect::<Vec<_>>()
            .join("-+-"),
    );
    out.push('\n');
    for row in rows {
        out.push_str(&line(row.iter().map(String::as_str).collect()));
    }
    out
}
