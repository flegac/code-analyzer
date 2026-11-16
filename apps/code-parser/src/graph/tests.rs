use super::*;

fn node(id: &str, kind: NodeKind) -> Node {
    Node {
        id: id.to_owned(),
        kind,
        name: id.to_owned(),
        parent: None,
        origin: Origin::Internal,
        loc: None,
        attrs: BTreeMap::new(),
    }
}

fn meta() -> Meta {
    Meta {
        name: "t".into(),
        languages: vec![],
        root: ".".into(),
        generator: Generator {
            name: "code-parser".into(),
            version: "0".into(),
        },
        generated_at: rfc3339_utc(0),
        revision: None,
        format: 0,
        domain: None,
    }
}

#[test]
fn timestamps_are_rfc3339() {
    assert_eq!(rfc3339_utc(0), "1970-01-01T00:00:00Z");
    assert_eq!(rfc3339_utc(1_793_392_153), "2026-10-30T20:29:13Z");
}

#[test]
fn edges_fold_and_upgrade_confidence() {
    let mut builder = GraphBuilder::default();
    builder.add_node(node("f", NodeKind::Function));
    builder.add_node(node("x", NodeKind::Field));
    builder.add_edge("f", "x", EdgeKind::Reads, Confidence::Heuristic);
    builder.add_edge("f", "x", EdgeKind::Reads, Confidence::Exact);
    builder.add_edge("f", "f", EdgeKind::Calls, Confidence::Exact);
    builder.add_edge("f", "missing", EdgeKind::Calls, Confidence::Exact);

    let graph = builder.finish(meta());

    assert_eq!(graph.edges.len(), 1);
    assert_eq!(graph.edges[0].count, 2);
    assert_eq!(graph.edges[0].confidence, Confidence::Exact);
}

#[test]
fn round_trips_through_json() {
    let mut builder = GraphBuilder::default();
    builder.add_node(node("a", NodeKind::Function));
    builder.add_node(Node {
        attrs: BTreeMap::from([
            ("lines".to_owned(), AttrValue::Number(3)),
            ("constant".to_owned(), AttrValue::Bool(true)),
            ("from".to_owned(), AttrValue::Text("x".to_owned())),
        ]),
        origin: Origin::External,
        ..node("b", NodeKind::Field)
    });
    builder.add_edge("a", "b", EdgeKind::Writes, Confidence::Heuristic);
    let graph = builder.finish(meta());

    let json = serde_json::to_string(&graph).unwrap();
    let back: CodeGraph = serde_json::from_str(&json).unwrap();

    assert_eq!(back, graph);
}

#[test]
fn output_is_sorted_by_id() {
    let mut builder = GraphBuilder::default();
    builder.add_node(node("b", NodeKind::Module));
    builder.add_node(node("a", NodeKind::Module));

    let ids: Vec<_> = builder
        .finish(meta())
        .nodes
        .into_iter()
        .map(|n| n.id)
        .collect();

    assert_eq!(ids, ["a", "b"]);
}
