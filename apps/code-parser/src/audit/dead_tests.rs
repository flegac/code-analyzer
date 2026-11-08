use super::tests::{edge, graph, module, node};
use super::*;
use crate::graph::{AttrValue, CodeGraph, Confidence, EdgeKind, Loc, Node, NodeKind};

fn function(id: &str, name: &str, lines: u32, parent: &str) -> Node {
    let mut function = node(id, NodeKind::Function, Some(parent));
    function.name = name.to_owned();
    function
        .attrs
        .insert("mentions".to_owned(), AttrValue::Number(1));
    function.loc = Some(Loc {
        file: "src/a.rs".to_owned(),
        line: 1,
        end_line: lines,
    });
    function
}

fn written(mut node: Node, times: u32) -> Node {
    node.attrs
        .insert("mentions".to_owned(), AttrValue::Number(times));
    node
}

fn typed(id: &str, kind: NodeKind, parent: &str) -> Node {
    written(node(id, kind, Some(parent)), 1)
}

fn dead(graph: &CodeGraph) -> Vec<(String, String)> {
    let mut found: Vec<(String, String)> = audit(graph, Notion::DeadCode, AuditOptions::default())
        .findings
        .into_iter()
        .map(|finding| match finding.subject {
            Subject::Node { id } => (finding.code, id),
            Subject::Link { .. } => unreachable!(),
        })
        .collect();
    found.sort();
    found
}

fn pair(code: &str, id: &str) -> (String, String) {
    (code.to_owned(), id.to_owned())
}

fn base() -> Vec<Node> {
    vec![
        module("a.rs", "src/a.rs"),
        function("a.rs::main", "main", 5, "a.rs"),
        function("a.rs::used", "used", 5, "a.rs"),
        function("a.rs::lonely", "lonely", 30, "a.rs"),
        function("a.rs::left", "left", 5, "a.rs"),
        function("a.rs::right", "right", 5, "a.rs"),
    ]
}

#[test]
fn finds_the_code_nothing_uses_and_the_loops_that_only_call_one_another() {
    let graph = graph(
        base(),
        vec![
            edge("a.rs::main", "a.rs::used", EdgeKind::Calls, 1),
            edge("a.rs::left", "a.rs::right", EdgeKind::Calls, 1),
            edge("a.rs::right", "a.rs::left", EdgeKind::Calls, 1),
        ],
    );

    assert_eq!(
        dead(&graph),
        [
            pair("DEAD001", "a.rs::lonely"),
            pair("DEAD002", "a.rs::left"),
            pair("DEAD002", "a.rs::right"),
        ]
    );
}

#[test]
fn weighs_the_code_by_its_lines() {
    let graph = graph(
        base(),
        vec![edge("a.rs::main", "a.rs::used", EdgeKind::Calls, 1)],
    );
    let report = audit(&graph, Notion::DeadCode, AuditOptions::default());
    let weight = |id: &str| {
        report
            .findings
            .iter()
            .find(|finding| {
                finding.code == "DEAD001"
                    && matches!(&finding.subject, Subject::Node { id: found } if found == id)
            })
            .map(|finding| finding.weight)
    };
    assert!(weight("a.rs::lonely").unwrap() > weight("a.rs::left").unwrap());
}

#[test]
fn what_a_file_or_a_guess_or_a_test_uses_is_alive() {
    let mut test = function("t.rs::check", "check", 3, "t.rs");
    test.attrs.insert("test".to_owned(), AttrValue::Bool(true));
    let mut nodes = base();
    nodes.extend([module("t.rs", "tests/t.rs"), test]);
    let mut guessed = edge("a.rs::main", "a.rs::left", EdgeKind::Calls, 1);
    guessed.confidence = Confidence::Heuristic;
    let graph = graph(
        nodes,
        vec![
            edge("a.rs", "a.rs::used", EdgeKind::Calls, 1),
            guessed,
            edge("t.rs::check", "a.rs::lonely", EdgeKind::Calls, 1),
        ],
    );

    assert_eq!(dead(&graph), [pair("DEAD001", "a.rs::right")]);
}

#[test]
fn reports_a_type_nobody_uses_instead_of_its_members_and_spares_what_implements_an_interface() {
    let mut nodes = base();
    nodes.extend([
        typed("a.rs::Dead", NodeKind::Class, "a.rs"),
        function("a.rs::Dead/one", "one", 4, "a.rs::Dead"),
        function("a.rs::Dead/two", "two", 4, "a.rs::Dead"),
        typed("a.rs::Shape", NodeKind::Interface, "a.rs"),
        function("a.rs::Shape/area", "area", 1, "a.rs::Shape"),
        typed("a.rs::Circle", NodeKind::Class, "a.rs"),
        function("a.rs::Circle/area", "area", 3, "a.rs::Circle"),
        function("a.rs::Circle/helper", "helper", 3, "a.rs::Circle"),
    ]);
    let graph = graph(
        nodes,
        vec![
            edge("a.rs::main", "a.rs::used", EdgeKind::Calls, 1),
            edge("a.rs::main", "a.rs::Circle", EdgeKind::Calls, 1),
            edge("a.rs::main", "a.rs::lonely", EdgeKind::Calls, 1),
            edge("a.rs::main", "a.rs::left", EdgeKind::Calls, 1),
            edge("a.rs::main", "a.rs::right", EdgeKind::Calls, 1),
            edge("a.rs::Circle", "a.rs::Shape", EdgeKind::Implements, 1),
        ],
    );

    assert_eq!(
        dead(&graph),
        [
            pair("DEAD001", "a.rs::Circle/helper"),
            pair("DEAD001", "a.rs::Dead"),
        ]
    );
}

#[test]
fn a_name_written_elsewhere_or_a_graph_without_the_count_is_left_alone() {
    let mut nodes = base();
    nodes[3] = written(nodes[3].clone(), 3);
    nodes[4].attrs.clear();
    let graph = graph(
        nodes,
        vec![edge("a.rs::main", "a.rs::used", EdgeKind::Calls, 1)],
    );

    assert_eq!(dead(&graph), [pair("DEAD001", "a.rs::right")]);
}
