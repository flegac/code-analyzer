//! The rules engine: runs the rules of a notion over a graph and puts what they find in a report.

use std::collections::BTreeMap;

use super::context::Context;
use super::report::{
    AppliesTo, Finding, GraphRef, Involved, Level, LinkMeasure, Measures, Notion, REPORT_SCHEMA,
    Report, RuleInfo, Subject, Summary,
};
use crate::graph::{CodeGraph, Generator};

/// Below this a finding is noise and is not kept.
const MIN_WEIGHT: f64 = 0.02;
/// A node next to a problem link carries this share of the weight of the worst one.
const LINK_SHARE: f64 = 0.5;

/// Where a rule writes what it finds: every finding is stamped with the code of the rule.
pub struct Findings<'a> {
    code: &'static str,
    items: &'a mut Vec<Finding>,
}

impl Findings<'_> {
    /// A problem about a node, with the other nodes that take part in it.
    pub fn node(
        &mut self,
        context: &Context<'_>,
        node: usize,
        weight: f64,
        message: impl Into<String>,
        involves: Vec<Involved>,
    ) {
        self.push(
            Subject::Node {
                id: context.node(node).id.clone(),
            },
            weight,
            message.into(),
            involves,
        );
    }

    pub fn link(
        &mut self,
        source: &str,
        target: &str,
        edge: &str,
        weight: f64,
        message: impl Into<String>,
    ) {
        self.push(
            Subject::Link {
                source: source.to_owned(),
                target: target.to_owned(),
                edge: edge.to_owned(),
            },
            weight,
            message.into(),
            Vec::new(),
        );
    }

    fn push(&mut self, subject: Subject, weight: f64, message: String, involves: Vec<Involved>) {
        let weight = weight.clamp(0.0, 1.0);
        if weight >= MIN_WEIGHT {
            self.items.push(Finding {
                code: self.code.to_owned(),
                weight,
                level: Level::of(weight),
                subject,
                message,
                involves,
            });
        }
    }
}

/// A way a design goes wrong. Rules are data: a catalogue entry and a check, so that a notion is just a list of them.
pub trait Rule {
    fn code(&self) -> &'static str;
    fn info(&self) -> RuleInfo;
    fn check(&self, context: &Context<'_>, found: &mut Findings<'_>);
}

/// A rule made of a catalogue entry and a function.
pub struct FnRule {
    pub code: &'static str,
    pub title: &'static str,
    pub summary: &'static str,
    pub why: &'static str,
    pub weight: &'static str,
    pub needs: &'static str,
    pub fix: &'static str,
    pub ignore: &'static str,
    pub applies_to: AppliesTo,
    pub run: fn(&Context<'_>, &mut Findings<'_>),
}

impl Rule for FnRule {
    fn code(&self) -> &'static str {
        self.code
    }

    fn info(&self) -> RuleInfo {
        RuleInfo {
            code: self.code.to_owned(),
            title: self.title.to_owned(),
            summary: self.summary.to_owned(),
            why: self.why.to_owned(),
            weight: self.weight.to_owned(),
            needs: self.needs.to_owned(),
            fix: self.fix.to_owned(),
            ignore: self.ignore.to_owned(),
            applies_to: self.applies_to,
        }
    }

    fn check(&self, context: &Context<'_>, found: &mut Findings<'_>) {
        (self.run)(context, found);
    }
}

#[derive(Debug, Clone, Copy, Default)]
pub struct AuditOptions {
    /// Whether the nodes of libraries are audited too.
    pub external: bool,
    /// Whether the tests (folders, spec files) are audited too.
    pub tests: bool,
}

/// Runs the rules of `notion` over `graph`.
pub fn audit(graph: &CodeGraph, notion: Notion, options: AuditOptions) -> Report {
    let rules = super::rules::for_notion(notion);
    let context = Context::new(graph, options);
    let mut findings = Vec::new();
    for rule in &rules {
        rule.check(
            &context,
            &mut Findings {
                code: rule.code(),
                items: &mut findings,
            },
        );
    }
    findings.sort_by(|a, b| {
        b.weight
            .total_cmp(&a.weight)
            .then_with(|| a.code.cmp(&b.code))
            .then_with(|| format!("{:?}", a.subject).cmp(&format!("{:?}", b.subject)))
    });

    let measures = measure(&findings);
    let summary = summarise(&context, &findings, &measures);
    Report {
        schema: REPORT_SCHEMA.to_owned(),
        notion,
        graph: GraphRef {
            name: graph.meta.name.clone(),
            revision: graph.meta.revision.clone(),
            generated_at: graph.meta.generated_at.clone(),
        },
        generator: Generator {
            name: env!("CARGO_PKG_NAME").to_owned(),
            version: env!("CARGO_PKG_VERSION").to_owned(),
        },
        rules: rules.iter().map(|rule| rule.info()).collect(),
        findings,
        measures,
        summary,
    }
}

/// The catalogue of the rules of a notion, without running them.
pub fn catalogue(notion: Notion) -> Vec<RuleInfo> {
    super::rules::for_notion(notion)
        .iter()
        .map(|rule| rule.info())
        .collect()
}

/// Findings add up so that no weight passes 1: two of 0.5 make 0.75.
pub fn combined(weights: impl IntoIterator<Item = f64>) -> f64 {
    1.0 - weights
        .into_iter()
        .fold(1.0, |rest, weight| rest * (1.0 - weight.clamp(0.0, 1.0)))
}

/// The weight of every link, then of every node: its own findings and a share of its worst link.
fn measure(findings: &[Finding]) -> Measures {
    let mut links: BTreeMap<(String, String), Vec<f64>> = BTreeMap::new();
    let mut nodes: BTreeMap<String, Vec<f64>> = BTreeMap::new();
    for finding in findings {
        match &finding.subject {
            Subject::Link { source, target, .. } => links
                .entry((source.clone(), target.clone()))
                .or_default()
                .push(finding.weight),
            Subject::Node { id } => nodes.entry(id.clone()).or_default().push(finding.weight),
        }
    }
    let link_weights: Vec<LinkMeasure> = links
        .into_iter()
        .map(|((source, target), weights)| LinkMeasure {
            source,
            target,
            weight: combined(weights),
        })
        .collect();
    for finding in findings {
        for involved in &finding.involves {
            nodes
                .entry(involved.id.clone())
                .or_default()
                .push(LINK_SHARE * finding.weight);
        }
    }
    for link in &link_weights {
        for end in [&link.source, &link.target] {
            nodes
                .entry(end.clone())
                .or_default()
                .push(LINK_SHARE * link.weight);
        }
    }
    Measures {
        nodes: nodes
            .into_iter()
            .map(|(id, weights)| (id, combined(weights)))
            .collect(),
        links: link_weights,
    }
}

fn summarise(context: &Context<'_>, findings: &[Finding], measures: &Measures) -> Summary {
    let mut by_level = BTreeMap::new();
    let mut by_code = BTreeMap::new();
    for finding in findings {
        *by_level.entry(finding.level).or_insert(0) += 1;
        *by_code.entry(finding.code.clone()).or_insert(0) += 1;
    }
    let _ = measures;
    Summary {
        nodes: context.nodes().count(),
        links: context.uses().count(),
        findings: findings.len(),
        by_level,
        by_code,
    }
}
