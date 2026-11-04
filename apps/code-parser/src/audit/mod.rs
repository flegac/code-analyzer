//! The audit of a graph: rules that tell where a design goes wrong, and the report they produce. It reads a
//! `code-graph/3` and knows nothing of how the graph was parsed nor of how it will be shown: the report is the only thing
//! that leaves (`docs/problem-report-format.md`).

mod context;
mod digest;
mod engine;
pub mod louvain;
mod report;
mod rules;
pub mod scc;

pub use digest::{DIGEST_SCHEMA, Digest, DigestOptions, digest};
pub use engine::{AuditOptions, Findings, FnRule, Rule, audit, catalogue, combined};
pub use report::{
    AppliesTo, Finding, GraphRef, Level, LinkMeasure, Measures, Notion, REPORT_SCHEMA, Report,
    RuleInfo, Subject, Summary,
};

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;

    use super::*;
    use crate::graph::{
        CodeGraph, Confidence, Edge, EdgeKind, Generator, Meta, Node, NodeKind, Origin, SCHEMA,
    };

    fn node(id: &str, kind: NodeKind, parent: Option<&str>) -> Node {
        Node {
            id: id.to_owned(),
            kind,
            name: id.to_owned(),
            parent: parent.map(str::to_owned),
            origin: Origin::Internal,
            loc: None,
            attrs: BTreeMap::new(),
        }
    }

    fn edge(source: &str, target: &str, kind: EdgeKind, count: u32) -> Edge {
        Edge {
            source: source.to_owned(),
            target: target.to_owned(),
            kind,
            count,
            confidence: Confidence::Exact,
        }
    }

    fn graph(nodes: Vec<Node>, edges: Vec<Edge>) -> CodeGraph {
        CodeGraph {
            schema: SCHEMA.to_owned(),
            meta: Meta {
                name: "t".into(),
                languages: vec![],
                root: ".".into(),
                generator: Generator {
                    name: "t".into(),
                    version: "0".into(),
                },
                generated_at: String::new(),
                revision: None,
                format: 0,
            },
            nodes,
            edges,
            views: vec![],
        }
    }

    fn codes(report: &Report) -> Vec<&str> {
        report
            .findings
            .iter()
            .map(|finding| finding.code.as_str())
            .collect()
    }

    #[test]
    fn every_notion_documents_its_rules_with_codes_of_its_own() {
        for notion in Notion::ALL {
            let rules = catalogue(notion);
            assert!(!rules.is_empty());
            let mut seen = std::collections::HashSet::new();
            for rule in rules {
                assert!(rule.code.starts_with(notion.prefix()), "{}", rule.code);
                assert!(seen.insert(rule.code.clone()), "{} twice", rule.code);
                for text in [
                    &rule.title,
                    &rule.summary,
                    &rule.why,
                    &rule.weight,
                    &rule.needs,
                ] {
                    assert!(text.len() > 8, "{}", rule.code);
                }
            }
        }
    }

    #[test]
    fn finds_import_cycles_in_the_hierarchy() {
        let graph = graph(
            vec![
                node("m1", NodeKind::Module, None),
                node("m2", NodeKind::Module, None),
                node("m3", NodeKind::Module, None),
            ],
            vec![
                edge("m1", "m2", EdgeKind::Imports, 1),
                edge("m2", "m1", EdgeKind::Imports, 1),
                edge("m2", "m3", EdgeKind::Imports, 1),
            ],
        );

        let report = audit(&graph, Notion::Hierarchy, AuditOptions::default());

        assert!(codes(&report).contains(&"ARC001"));
        assert!(report.measures.nodes["m1"] >= 0.6);
        assert!(report.measures.links.iter().any(|link| link.source == "m1"
            && link.target == "m2"
            && (link.weight - 1.0).abs() < 1e-9));
        assert!(
            !report
                .measures
                .links
                .iter()
                .any(|link| link.source == "m2" && link.target == "m3")
        );
    }

    #[test]
    fn weighs_data_of_another_cluster_and_writes_more_than_reads() {
        // two tight groups, each an operation and its data, and one operation reaching over
        let mut nodes = Vec::new();
        let mut edges = Vec::new();
        for group in ["a", "b"] {
            for index in 0..6 {
                nodes.push(node(
                    &format!("{group}.op{index}"),
                    NodeKind::Function,
                    None,
                ));
                nodes.push(node(&format!("{group}.d{index}"), NodeKind::Field, None));
                for other in 0..6 {
                    edges.push(edge(
                        &format!("{group}.op{index}"),
                        &format!("{group}.d{other}"),
                        EdgeKind::Writes,
                        3,
                    ));
                }
            }
        }
        edges.push(edge("a.op0", "b.d0", EdgeKind::Reads, 1));
        edges.push(edge("a.op1", "b.d1", EdgeKind::Writes, 1));
        let graph = graph(nodes, edges);

        let report = audit(&graph, Notion::DataOriented, AuditOptions::default());

        let weight = |source: &str, target: &str| {
            report
                .measures
                .links
                .iter()
                .find(|link| link.source == source && link.target == target)
                .map(|link| link.weight)
        };
        assert_eq!(weight("a.op0", "b.d0"), Some(0.6));
        assert_eq!(weight("a.op1", "b.d1"), Some(0.9));
        assert_eq!(weight("a.op2", "a.d2"), None);
    }

    #[test]
    fn puts_the_heaviest_findings_first_and_never_passes_one() {
        let users: Vec<Node> = (0..40)
            .map(|index| node(&format!("u{index}"), NodeKind::Function, None))
            .collect();
        let mut nodes = vec![
            node("hub", NodeKind::Function, None),
            node("x", NodeKind::Function, None),
            node("y", NodeKind::Function, None),
        ];
        nodes.extend(users.clone());
        let mut edges: Vec<Edge> = users
            .iter()
            .map(|user| edge(&user.id, "hub", EdgeKind::Calls, 60))
            .collect();
        edges.push(edge("x", "y", EdgeKind::Calls, 1));
        edges.push(edge("y", "x", EdgeKind::Calls, 1));
        let graph = graph(nodes, edges);

        let report = audit(&graph, Notion::Usage, AuditOptions::default());

        assert!(
            report
                .findings
                .windows(2)
                .all(|pair| pair[0].weight >= pair[1].weight)
        );
        assert!(report.measures.nodes.values().all(|weight| *weight <= 1.0));
        assert!(report.measures.nodes["hub"] > 0.9);
        assert!(codes(&report).contains(&"USE004"));
        assert!(codes(&report).contains(&"USE005"));
        assert_eq!(report.summary.findings, report.findings.len());
    }

    #[test]
    fn leaves_the_nodes_of_libraries_out_unless_asked() {
        let mut library = node("lib::f", NodeKind::Function, None);
        library.origin = Origin::External;
        let graph = graph(
            vec![node("a", NodeKind::Function, None), library],
            vec![edge("a", "lib::f", EdgeKind::Calls, 1)],
        );

        let without = audit(&graph, Notion::Usage, AuditOptions::default());
        let with = audit(&graph, Notion::Usage, AuditOptions { external: true });

        assert!(!without.measures.nodes.contains_key("lib::f"));
        assert!(with.summary.nodes > without.summary.nodes);
    }

    #[test]
    fn the_report_round_trips_as_json() {
        let graph = graph(vec![node("a", NodeKind::Function, None)], vec![]);

        let report = audit(&graph, Notion::Usage, AuditOptions::default());
        let text = serde_json::to_string(&report).unwrap();
        let again: Report = serde_json::from_str(&text).unwrap();

        assert_eq!(again.schema, REPORT_SCHEMA);
        assert_eq!(again.notion, Notion::Usage);
        assert!(text.contains("\"notion\":\"usage\""));
    }

    #[test]
    fn digests_the_findings_of_every_notion_as_data() {
        let users: Vec<Node> = (0..12)
            .map(|index| node(&format!("u{index}"), NodeKind::Function, None))
            .collect();
        let mut nodes = vec![node("hub", NodeKind::Function, None)];
        nodes.extend(users.clone());
        let edges: Vec<Edge> = users
            .iter()
            .map(|user| edge(&user.id, "hub", EdgeKind::Calls, 30))
            .collect();
        let graph = graph(nodes, edges);
        let reports: Vec<Report> = Notion::ALL
            .into_iter()
            .map(|notion| audit(&graph, notion, AuditOptions::default()))
            .collect();

        let digest = digest(&graph, &reports, DigestOptions { per_rule: 2 });

        assert_eq!(digest.schema, DIGEST_SCHEMA);
        assert_eq!(digest.notions, ["data-oriented", "hierarchy", "usage"]);
        // the rules that found something, heaviest first, with how many they found in all
        assert!(
            digest
                .rules
                .windows(2)
                .all(|pair| pair[0].worst >= pair[1].worst)
        );
        let unused = digest
            .rules
            .iter()
            .find(|rule| rule.code == "USE003")
            .unwrap();
        assert!(unused.count > 2);
        // each rule keeps at most its heaviest findings, and the digest says what it knows of the nodes concerned
        assert!(
            digest
                .findings
                .iter()
                .filter(|finding| finding.code == "USE003")
                .count()
                <= 2
        );
        assert!(
            digest
                .findings
                .windows(2)
                .all(|pair| pair[0].weight >= pair[1].weight)
        );
        for finding in &digest.findings {
            if let Subject::Node { id } = &finding.subject {
                assert!(digest.nodes.contains_key(id), "{id}");
            }
        }
        assert_eq!(digest.nodes["hub"].used_by, 12);
        let json = serde_json::to_value(&digest).unwrap();
        assert_eq!(json["project"]["name"], "t");
        assert!(json["nodes"]["hub"]["usedBy"].is_number());
    }
}
