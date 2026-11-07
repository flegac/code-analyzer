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

pub use context::AuditOptions;
pub use digest::{DIGEST_SCHEMA, Digest, DigestOptions, digest};
pub use engine::{Findings, FnRule, Rule, audit, catalogue, combined};
pub use report::{
    AppliesTo, Finding, GraphRef, Involved, Level, LinkMeasure, Measures, Notion, REPORT_SCHEMA,
    Report, RuleInfo, Subject, Summary,
};

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;

    use super::*;
    use crate::graph::{
        AttrValue, CodeGraph, Confidence, Edge, EdgeKind, Generator, Meta, Node, NodeKind, Origin,
        SCHEMA,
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

    fn module(id: &str, file: &str) -> Node {
        let mut module = node(id, NodeKind::Module, None);
        module.loc = Some(crate::graph::Loc {
            file: file.to_owned(),
            line: 1,
            end_line: 10,
        });
        module
    }

    fn hub(imports: usize) -> CodeGraph {
        let mut nodes = vec![module("hub", "src/hub.rs")];
        let mut edges = Vec::new();
        for index in 0..imports {
            nodes.push(module(&format!("m{index}"), &format!("src/m{index}.rs")));
            edges.push(edge("hub", &format!("m{index}"), EdgeKind::Imports, 1));
        }
        graph(nodes, edges)
    }

    #[test]
    fn flags_the_files_longer_the_more_the_longer_they_are() {
        let long = |id: &str, last: u32| {
            let mut file = module(id, &format!("src/{id}.rs"));
            file.loc.as_mut().unwrap().end_line = last;
            file
        };
        let graph = graph(
            vec![long("fine", 200), long("long", 600), long("huge", 3000)],
            vec![],
        );
        let report = audit(&graph, Notion::Hierarchy, AuditOptions::default());
        let weight = |id: &str| {
            report
                .findings
                .iter()
                .find(|finding| {
                    finding.code == "ARC006"
                        && matches!(&finding.subject, Subject::Node { id: found } if found == id)
                })
                .map(|finding| finding.weight)
        };
        assert_eq!(weight("fine"), None);
        assert!((weight("long").unwrap() - 0.5).abs() < 1e-9);
        assert_eq!(weight("huge"), Some(1.0));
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
                    &rule.fix,
                    &rule.ignore,
                ] {
                    assert!(text.len() > 8, "{}", rule.code);
                }
            }
        }
    }

    #[test]
    fn finds_an_import_cycle_once_and_says_how_to_cut_it() {
        let graph = graph(
            vec![
                module("m1", "src/one.rs"),
                module("m2", "src/two.rs"),
                module("m3", "src/three.rs"),
            ],
            vec![
                edge("m1", "m2", EdgeKind::Imports, 4),
                edge("m2", "m1", EdgeKind::Imports, 1),
                edge("m2", "m3", EdgeKind::Imports, 1),
            ],
        );

        let report = audit(&graph, Notion::Hierarchy, AuditOptions::default());

        let cycles: Vec<&Finding> = report
            .findings
            .iter()
            .filter(|finding| {
                finding.code == "ARC001" && matches!(finding.subject, Subject::Node { .. })
            })
            .collect();
        assert_eq!(cycles.len(), 1);
        let cycle = cycles[0];
        assert!(
            cycle.message.contains("2 files import one another"),
            "{}",
            cycle.message
        );
        assert!(
            cycle
                .message
                .contains("`src/one.rs` → `src/two.rs` → `src/one.rs`"),
            "{}",
            cycle.message
        );
        assert!(
            cycle
                .message
                .contains("Cheapest import to cut: `src/two.rs` → `src/one.rs`"),
            "{}",
            cycle.message
        );
        assert_eq!(cycle.involves.len(), 2);
        assert!(report.measures.nodes["m1"] >= 0.6);
        assert!(
            report
                .measures
                .links
                .iter()
                .any(|link| link.source == "m1" && link.target == "m2")
        );
        assert!(!report.measures.nodes.contains_key("m3"));
    }

    #[test]
    fn a_folder_and_what_it_holds_are_not_a_cycle() {
        let mut child = module("pkg.child", "src/pkg/child.rs");
        child.parent = Some("pkg".to_owned());
        let graph = graph(
            vec![node("pkg", NodeKind::Package, None), child],
            vec![
                edge("pkg", "pkg.child", EdgeKind::Imports, 1),
                edge("pkg.child", "pkg", EdgeKind::Imports, 1),
            ],
        );

        let report = audit(&graph, Notion::Hierarchy, AuditOptions::default());

        assert!(report.findings.is_empty());
    }

    fn folders_with_files(folders: &[&str], files: &[(&str, &str)]) -> Vec<Node> {
        let mut nodes: Vec<Node> = folders
            .iter()
            .map(|id| node(id, NodeKind::Package, None))
            .collect();
        for (id, folder) in files {
            let mut file = module(id, &format!("src/{id}.rs"));
            file.parent = Some((*folder).to_owned());
            nodes.push(file);
        }
        nodes
    }

    fn against_the_grain(report: &Report) -> Vec<&Finding> {
        report
            .findings
            .iter()
            .filter(|finding| finding.code == "ARC005")
            .collect()
    }

    #[test]
    fn finds_the_imports_that_go_against_the_way_most_imports_between_two_folders_go() {
        let graph = graph(
            folders_with_files(
                &["a", "b"],
                &[("a1", "a"), ("a2", "a"), ("b1", "b"), ("b2", "b")],
            ),
            vec![
                edge("b1", "a1", EdgeKind::Imports, 5),
                edge("b2", "a2", EdgeKind::Imports, 4),
                edge("a1", "b2", EdgeKind::Imports, 1),
            ],
        );

        let report = audit(&graph, Notion::Hierarchy, AuditOptions::default());

        let found = against_the_grain(&report);
        assert_eq!(found.len(), 2);
        let folder = found
            .iter()
            .find(|finding| matches!(&finding.subject, Subject::Node { id } if id == "a"))
            .unwrap();
        assert!(
            folder
                .message
                .starts_with("1 import from `a` to `b`, while 9 go from `b` to `a`"),
            "{}",
            folder.message
        );
        assert!(
            folder.message.contains("`src/a1.rs → src/b2.rs`")
                || folder.message.contains("a1 → b2"),
            "{}",
            folder.message
        );
        assert!((folder.weight - 0.84).abs() < 1e-9, "{}", folder.weight);
        assert_eq!(folder.involves[0].id, "b");
        assert!(found.iter().any(|finding| matches!(
            &finding.subject,
            Subject::Link { source, target, edge } if source == "a1" && target == "b2" && edge == "imports"
        )));
        assert!(report.measures.nodes["b"] > 0.0);
    }

    #[test]
    fn an_even_split_or_a_folder_in_a_folder_has_no_wrong_way() {
        let even = graph(
            folders_with_files(&["a", "b"], &[("a1", "a"), ("b1", "b")]),
            vec![
                edge("a1", "b1", EdgeKind::Imports, 2),
                edge("b1", "a1", EdgeKind::Imports, 2),
            ],
        );
        let mut nested_files = folders_with_files(&["a", "a.b"], &[("a1", "a"), ("b1", "a.b")]);
        nested_files[1].parent = Some("a".to_owned());
        let nested = graph(
            nested_files,
            vec![
                edge("a1", "b1", EdgeKind::Imports, 5),
                edge("b1", "a1", EdgeKind::Imports, 1),
            ],
        );

        for graph in [even, nested] {
            let report = audit(&graph, Notion::Hierarchy, AuditOptions::default());
            assert!(against_the_grain(&report).is_empty());
        }
    }

    #[test]
    fn compares_the_folders_side_by_side_inside_the_folder_that_holds_them() {
        let mut nodes = folders_with_files(
            &["p", "p.a", "p.b"],
            &[("a1", "p.a"), ("a2", "p.a"), ("b1", "p.b")],
        );
        nodes[1].parent = Some("p".to_owned());
        nodes[2].parent = Some("p".to_owned());
        let graph = graph(
            nodes,
            vec![
                edge("a1", "b1", EdgeKind::Imports, 3),
                edge("a2", "b1", EdgeKind::Imports, 3),
                edge("b1", "a1", EdgeKind::Imports, 1),
            ],
        );

        let report = audit(&graph, Notion::Hierarchy, AuditOptions::default());

        let found = against_the_grain(&report);
        assert!(
            found
                .iter()
                .any(|finding| matches!(&finding.subject, Subject::Node { id } if id == "p.b"))
        );
    }

    #[test]
    fn says_how_a_file_importing_a_lot_spreads() {
        let report = audit(&hub(14), Notion::Hierarchy, AuditOptions::default());

        let finding = report
            .findings
            .iter()
            .find(|finding| finding.code == "ARC004")
            .unwrap();
        assert!(
            finding.message.starts_with("imports 14 files"),
            "{}",
            finding.message
        );
    }

    #[test]
    fn leaves_out_the_tests_and_the_links_guessed_from_a_name() {
        let mut graph = hub(14);
        for node in &mut graph.nodes {
            if node.id == "hub" {
                node.loc.as_mut().unwrap().file = "src/hub.spec.ts".to_owned();
            }
        }
        let report = audit(&graph, Notion::Hierarchy, AuditOptions::default());
        assert!(report.findings.is_empty());
        let report = audit(
            &graph,
            Notion::Hierarchy,
            AuditOptions {
                tests: true,
                ..AuditOptions::default()
            },
        );
        assert!(codes(&report).contains(&"ARC004"));

        let mut guessed = hub(14);
        for edge in &mut guessed.edges {
            edge.confidence = Confidence::Heuristic;
        }
        let report = audit(&guessed, Notion::Hierarchy, AuditOptions::default());
        assert!(report.findings.is_empty());
    }

    #[test]
    fn leaves_out_what_a_marked_test_module_holds_even_when_flattened() {
        let located = |id: &str, line: u32, end_line: u32, test: bool| {
            let mut node = node(id, NodeKind::Function, Some("m"));
            node.loc = Some(crate::graph::Loc {
                file: "src/lib.rs".to_owned(),
                line,
                end_line,
            });
            if test {
                node.attrs.insert("test".to_owned(), AttrValue::Bool(true));
            }
            node
        };
        let graph = graph(
            vec![
                module("m", "src/lib.rs"),
                located("tests", 2, 9, true),
                located("helper", 4, 5, false),
                located("real", 11, 12, false),
            ],
            vec![],
        );

        let context = context::Context::new(&graph, AuditOptions::default());
        let kept: Vec<&str> = context
            .nodes()
            .map(|position| context.node(position).id.as_str())
            .collect();

        assert_eq!(kept, ["m", "real"]);
    }

    #[test]
    fn finds_data_written_from_outside_its_type_and_names_who_writes() {
        let mut data = node("a.rs::Facts/defs", NodeKind::Field, Some("a.rs::Facts"));
        data.name = "defs".to_owned();
        let mut other = node("a.rs::Facts/locals", NodeKind::Field, Some("a.rs::Facts"));
        other.name = "locals".to_owned();
        let graph = graph(
            vec![
                module("a.rs", "src/a.rs"),
                node("a.rs::Facts", NodeKind::Class, Some("a.rs")),
                data,
                other,
                module("b.rs", "src/b.rs"),
                node("b.rs::Cx", NodeKind::Class, Some("b.rs")),
                node("b.rs::Cx/define", NodeKind::Method, Some("b.rs::Cx")),
                node("b.rs::Cx/bind", NodeKind::Method, Some("b.rs::Cx")),
                node("a.rs::Facts/new", NodeKind::Method, Some("a.rs::Facts")),
            ],
            vec![
                edge("b.rs::Cx/define", "a.rs::Facts/defs", EdgeKind::Writes, 1),
                edge("b.rs::Cx/bind", "a.rs::Facts/locals", EdgeKind::Writes, 1),
                edge("a.rs::Facts/new", "a.rs::Facts/defs", EdgeKind::Writes, 1),
            ],
        );

        let report = audit(&graph, Notion::DataOriented, AuditOptions::default());

        assert_eq!(report.findings.len(), 1);
        let finding = &report.findings[0];
        assert_eq!(finding.code, "DOP001");
        assert_eq!(
            finding.subject,
            Subject::Node {
                id: "a.rs::Facts".to_owned()
            }
        );
        assert!(
            finding
                .message
                .starts_with("2 operations write 2 fields of `Facts`"),
            "{}",
            finding.message
        );
        assert!(
            finding
                .involves
                .iter()
                .any(|involved| involved.id == "b.rs::Cx/define" && involved.role == "writes defs")
        );
        assert!(
            finding
                .involves
                .iter()
                .all(|involved| involved.id != "a.rs::Facts/new")
        );
    }

    #[test]
    fn puts_the_heaviest_findings_first_and_never_passes_one() {
        let report = audit(&hub(60), Notion::Hierarchy, AuditOptions::default());

        assert!(
            report
                .findings
                .windows(2)
                .all(|pair| pair[0].weight >= pair[1].weight)
        );
        assert!(report.measures.nodes.values().all(|weight| *weight <= 1.0));
        assert!(report.measures.nodes["hub"] > 0.9);
        assert_eq!(report.summary.findings, report.findings.len());
    }

    #[test]
    fn leaves_the_nodes_of_libraries_out_unless_asked() {
        let mut library = module("lib", "lib.rs");
        library.origin = Origin::External;
        let graph = graph(
            vec![module("a", "src/a.rs"), library],
            vec![edge("a", "lib", EdgeKind::Imports, 1)],
        );

        let without = audit(&graph, Notion::Hierarchy, AuditOptions::default());
        let with = audit(
            &graph,
            Notion::Hierarchy,
            AuditOptions {
                external: true,
                ..AuditOptions::default()
            },
        );

        assert!(with.summary.nodes > without.summary.nodes);
    }

    #[test]
    fn the_report_round_trips_as_json() {
        let report = audit(&hub(14), Notion::Hierarchy, AuditOptions::default());
        let text = serde_json::to_string(&report).unwrap();
        let again: Report = serde_json::from_str(&text).unwrap();

        assert_eq!(again, report);
        assert_eq!(again.schema, REPORT_SCHEMA);
        assert!(text.contains("\"notion\":\"hierarchy\""));
    }

    #[test]
    fn digests_the_findings_of_every_notion_as_data() {
        let graph = hub(60);
        let reports: Vec<Report> = Notion::ALL
            .into_iter()
            .map(|notion| audit(&graph, notion, AuditOptions::default()))
            .collect();

        let digest = digest(&graph, &reports, DigestOptions { per_rule: 2 });

        assert_eq!(digest.schema, DIGEST_SCHEMA);
        assert_eq!(digest.notions, ["data-oriented", "hierarchy"]);
        assert!(
            digest
                .rules
                .windows(2)
                .all(|pair| pair[0].worst >= pair[1].worst)
        );
        let imports = digest
            .rules
            .iter()
            .find(|rule| rule.code == "ARC004")
            .unwrap();
        assert_eq!(imports.count, 1);
        assert!(
            !imports.fix.is_empty() && !imports.ignore.is_empty() && !imports.summary.is_empty()
        );
        for finding in &digest.findings {
            if let Subject::Node { id } = &finding.subject {
                assert!(digest.nodes.contains_key(id), "{id}");
            }
            for involved in &finding.involves {
                assert!(digest.nodes.contains_key(&involved.id), "{}", involved.id);
            }
        }
        assert_eq!(digest.nodes["hub"].uses, 60);
        let json = serde_json::to_value(&digest).unwrap();
        assert_eq!(json["project"]["name"], "t");
        assert!(json["nodes"]["hub"]["uses"].is_number());
    }
}
