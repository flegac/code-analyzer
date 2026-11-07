use super::*;

/// Two triangles joined by one weak edge.
fn two_triangles() -> WeightedGraph {
    let mut graph = WeightedGraph::new(6);
    for (a, b) in [(0, 1), (1, 2), (0, 2), (3, 4), (4, 5), (3, 5)] {
        graph.add_edge(a, b, 1.0);
    }
    graph.add_edge(2, 3, 0.1);
    graph
}

#[test]
fn separates_two_dense_groups() {
    let graph = two_triangles();

    let partition = graph.communities(1.0);

    assert_eq!(partition, [0, 0, 0, 1, 1, 1]);
    assert!(graph.modularity(&partition, 1.0) > graph.modularity(&[0; 6], 1.0));
}

#[test]
fn a_higher_resolution_splits_further() {
    let mut graph = WeightedGraph::new(4);
    graph.add_edge(0, 1, 1.0);
    graph.add_edge(2, 3, 1.0);
    graph.add_edge(1, 2, 0.6);

    assert_eq!(graph.communities(1.0).iter().max(), Some(&1));
    assert_eq!(graph.communities(4.0).iter().max(), Some(&3));
}

#[test]
fn isolated_nodes_stay_alone() {
    let mut graph = WeightedGraph::new(3);
    graph.add_edge(0, 1, 1.0);

    assert_eq!(graph.communities(1.0), [0, 0, 1]);
}

#[test]
fn modularity_of_an_empty_graph_is_zero() {
    assert!(WeightedGraph::new(2).modularity(&[0, 1], 1.0).abs() < f64::EPSILON);
}
