use super::*;
use crate::usage::fixtures;

fn options() -> Options {
    Options {
        usage: UsageOptions::default(),
        resolution: 1.0,
        min_similarity: 0.1,
        generated_at: String::new(),
    }
}

#[test]
fn splits_a_type_holding_two_unrelated_clusters() {
    let proposal = propose(&fixtures::graph(), &options());
    let group_of = |field: &str| {
        proposal
            .report
            .groups
            .iter()
            .find(|g| g.fields.iter().any(|f| f == field))
            .map(|g| g.name.clone())
            .unwrap()
    };

    assert_eq!(group_of("m::Shape/x"), group_of("m::Shape/y"));
    assert_eq!(group_of("m::Shape/color"), group_of("m::Shape/width"));
    assert_ne!(group_of("m::Shape/x"), group_of("m::Shape/color"));
    assert_eq!(group_of("m::Shape/unused"), "Unused");
    assert!(proposal.report.after.cohesion > proposal.report.before.cohesion);
    assert!(proposal.report.after.modularity > proposal.report.before.modularity);
    assert_eq!(proposal.report.unused, ["m::Shape/unused"]);
}

#[test]
fn transformations_follow_their_data() {
    let proposal = propose(&fixtures::graph(), &options());
    let graph = &proposal.graph;
    let id_from = |original: &str| {
        graph
            .nodes
            .iter()
            .find(|n| n.attrs.get("from") == Some(&AttrValue::Text(original.to_owned())))
            .unwrap()
            .clone()
    };

    let move_to = id_from("m::Shape/move_to");
    let x = id_from("m::Shape/x");
    assert_eq!(move_to.parent, x.parent);
    assert!(
        graph
            .edges
            .iter()
            .any(|e| e.source == move_to.id && e.target == x.id && e.kind == EdgeKind::Writes)
    );
    assert_eq!(graph.meta.name, "shapes-dop");
    assert_eq!(graph.views[0].name, "data-flow");
}

#[test]
fn keeps_calls_between_proposed_nodes() {
    let proposal = propose(&fixtures::graph(), &options());
    let graph = &proposal.graph;

    let main = graph
        .nodes
        .iter()
        .find(|n| n.attrs.get("from") == Some(&AttrValue::Text("m::main".into())))
        .unwrap();
    assert_eq!(main.kind, NodeKind::Function);
    assert_eq!(
        graph
            .edges
            .iter()
            .filter(|e| e.source == main.id && e.kind == EdgeKind::Calls)
            .count(),
        2
    );
}

#[test]
fn names_identifiers_by_words() {
    assert_eq!(tokens("fooBar_baz2"), ["foo", "bar", "baz2"]);
    assert_eq!(pascal(&tokens("grid_size")), "GridSize");
    assert_eq!(simple_name("pkg.mod::Cls/field"), "field");
}
