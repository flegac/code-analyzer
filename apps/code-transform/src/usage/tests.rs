use super::*;

#[test]
fn collects_data_transformations_and_weights() {
    let usage = Usage::from_graph(&fixtures::graph(), UsageOptions::default());

    assert_eq!(usage.data.len(), 5);
    assert_eq!(usage.transformations.len(), 5);
    let x = usage.data.iter().position(|id| id == "m::Shape/x").unwrap();
    let move_to = usage
        .transformations
        .iter()
        .position(|id| id == "m::Shape/move_to")
        .unwrap();
    assert!(usage.used_by[x].contains(&(move_to, 2.0)));
    assert_eq!(usage.unused().len(), 1);
    assert_eq!(usage.current_group[x], "m::Shape");
}

#[test]
fn links_only_data_used_together() {
    let usage = Usage::from_graph(&fixtures::graph(), UsageOptions::default());
    let index = |id: &str| usage.data.iter().position(|d| d == id).unwrap();

    let graph = usage.similarity_graph(0.1);
    let partition = graph.communities(1.0);

    assert_eq!(
        partition[index("m::Shape/x")],
        partition[index("m::Shape/y")]
    );
    assert_eq!(
        partition[index("m::Shape/color")],
        partition[index("m::Shape/width")]
    );
    assert_ne!(
        partition[index("m::Shape/x")],
        partition[index("m::Shape/color")]
    );
}
