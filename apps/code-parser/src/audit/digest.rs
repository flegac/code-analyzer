//! The `problem-digest/1` document: the findings of every notion with what a viewer needs to rank, filter and write them up
//! (where each node is in the code, how many nodes use it and how many it uses), as data. It writes no text: how the
//! problems are laid out, filtered and worded is up to the viewer.

use std::collections::{BTreeMap, BTreeSet, HashMap};

use serde::Serialize;

use super::{Finding, Involved, Level, Report, Subject};
use crate::graph::{CodeGraph, EdgeKind, NodeKind};

pub const DIGEST_SCHEMA: &str = "problem-digest/1";

/// How much of each rule the digest holds.
#[derive(Debug, Clone, Copy)]
pub struct DigestOptions {
    /// Findings kept for each rule, the heaviest first; the others are only counted.
    pub per_rule: usize,
}

impl Default for DigestOptions {
    fn default() -> Self {
        Self { per_rule: 100 }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Digest {
    pub schema: &'static str,
    pub project: ProjectRef,
    pub audited: Audited,
    pub notions: Vec<&'static str>,
    pub rules: Vec<DigestRule>,
    /// The heaviest findings of every rule, heaviest first.
    pub findings: Vec<DigestFinding>,
    /// What is known of every node a finding is about (or a link's ends), by id.
    pub nodes: BTreeMap<String, DigestNode>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectRef {
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub revision: Option<String>,
    pub generated_at: String,
    pub languages: Vec<String>,
}

#[derive(Debug, Clone, Copy, Serialize)]
pub struct Audited {
    pub nodes: usize,
    pub links: usize,
}

/// A rule that ran, with how many findings it made in all.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DigestRule {
    pub code: String,
    pub notion: &'static str,
    pub title: String,
    pub summary: String,
    pub why: String,
    pub weight: String,
    pub fix: String,
    pub ignore: String,
    pub count: usize,
    pub worst: f64,
}

#[derive(Debug, Clone, Serialize)]
pub struct DigestFinding {
    pub code: String,
    pub notion: &'static str,
    pub weight: f64,
    pub level: Level,
    pub subject: Subject,
    pub message: String,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub involves: Vec<Involved>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DigestNode {
    pub kind: NodeKind,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub file: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub line: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub end_line: Option<u32>,
    /// Nodes that use it, and nodes it uses (hierarchy links left out).
    pub used_by: usize,
    pub uses: usize,
}

/// The digest of the audits (one per notion) of `graph`.
pub fn digest(graph: &CodeGraph, reports: &[Report], options: DigestOptions) -> Digest {
    let mut rules = Vec::new();
    let mut findings: Vec<DigestFinding> = Vec::new();
    for report in reports {
        let notion = report.notion.id();
        for rule in &report.rules {
            let mine: Vec<&Finding> = report
                .findings
                .iter()
                .filter(|finding| finding.code == rule.code)
                .collect();
            if mine.is_empty() {
                continue;
            }
            rules.push(DigestRule {
                code: rule.code.clone(),
                notion,
                title: rule.title.clone(),
                summary: rule.summary.clone(),
                why: rule.why.clone(),
                weight: rule.weight.clone(),
                fix: rule.fix.clone(),
                ignore: rule.ignore.clone(),
                count: mine.len(),
                worst: mine
                    .iter()
                    .map(|finding| finding.weight)
                    .fold(0.0, f64::max),
            });
            findings.extend(mine.into_iter().take(options.per_rule).map(|finding| {
                DigestFinding {
                    code: finding.code.clone(),
                    notion,
                    weight: finding.weight,
                    level: finding.level,
                    subject: finding.subject.clone(),
                    message: finding
                        .message
                        .split_whitespace()
                        .collect::<Vec<_>>()
                        .join(" "),
                    involves: finding.involves.clone(),
                }
            }));
        }
    }
    rules.sort_by(|a, b| {
        b.worst
            .total_cmp(&a.worst)
            .then(b.count.cmp(&a.count))
            .then_with(|| a.code.cmp(&b.code))
    });
    findings.sort_by(|a, b| {
        b.weight
            .total_cmp(&a.weight)
            .then_with(|| a.code.cmp(&b.code))
    });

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
    let by_id: HashMap<&str, &crate::graph::Node> = graph
        .nodes
        .iter()
        .map(|node| (node.id.as_str(), node))
        .collect();
    let mentioned: BTreeSet<&str> = findings
        .iter()
        .flat_map(|finding| {
            let subject = match &finding.subject {
                Subject::Node { id } => vec![id.as_str()],
                Subject::Link { source, target, .. } => vec![source.as_str(), target.as_str()],
            };
            let involved = finding.involves.iter().map(|involved| involved.id.as_str());
            subject.into_iter().chain(involved).collect::<Vec<_>>()
        })
        .collect();
    let nodes = mentioned
        .into_iter()
        .filter_map(|id| {
            let node = by_id.get(id)?;
            Some((
                id.to_owned(),
                DigestNode {
                    kind: node.kind,
                    file: node.loc.as_ref().map(|loc| loc.file.clone()),
                    line: node.loc.as_ref().map(|loc| loc.line),
                    end_line: node.loc.as_ref().map(|loc| loc.end_line),
                    used_by: users.get(id).copied().unwrap_or(0),
                    uses: used.get(id).copied().unwrap_or(0),
                },
            ))
        })
        .collect();

    Digest {
        schema: DIGEST_SCHEMA,
        project: ProjectRef {
            name: graph.meta.name.clone(),
            revision: graph.meta.revision.clone(),
            generated_at: graph.meta.generated_at.clone(),
            languages: graph.meta.languages.clone(),
        },
        audited: reports
            .first()
            .map(|report| Audited {
                nodes: report.summary.nodes,
                links: report.summary.links,
            })
            .unwrap_or(Audited { nodes: 0, links: 0 }),
        notions: reports.iter().map(|report| report.notion.id()).collect(),
        rules,
        findings,
        nodes,
    }
}
