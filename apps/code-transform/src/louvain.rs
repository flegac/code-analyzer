//! Modularity maximisation (Louvain method) on a small weighted undirected graph.
//! Deterministic: nodes are visited in index order and ties go to the lowest community.

/// Undirected weighted graph. Self loops count twice in the degree of their node.
#[derive(Debug, Clone, Default)]
pub struct WeightedGraph {
    adjacency: Vec<Vec<(usize, f64)>>,
    loops: Vec<f64>,
}

impl WeightedGraph {
    pub fn new(nodes: usize) -> Self {
        Self {
            adjacency: vec![Vec::new(); nodes],
            loops: vec![0.0; nodes],
        }
    }

    pub fn len(&self) -> usize {
        self.adjacency.len()
    }

    pub fn is_empty(&self) -> bool {
        self.adjacency.is_empty()
    }

    /// Adds an edge; calling it twice for the same pair adds the weights.
    pub fn add_edge(&mut self, a: usize, b: usize, weight: f64) {
        if weight <= 0.0 {
            return;
        }
        if a == b {
            self.loops[a] += weight;
            return;
        }
        self.adjacency[a].push((b, weight));
        self.adjacency[b].push((a, weight));
    }

    fn degree(&self, node: usize) -> f64 {
        self.adjacency[node]
            .iter()
            .map(|(_, weight)| weight)
            .sum::<f64>()
            + 2.0 * self.loops[node]
    }

    /// Sum of all degrees (twice the total edge weight).
    fn total_degree(&self) -> f64 {
        (0..self.len()).map(|node| self.degree(node)).sum()
    }

    /// Newman modularity of `partition` (community of each node), with a resolution `gamma`.
    pub fn modularity(&self, partition: &[usize], gamma: f64) -> f64 {
        let total = self.total_degree();
        if total == 0.0 {
            return 0.0;
        }
        let communities = partition.iter().max().map_or(0, |max| max + 1);
        let mut inside = vec![0.0; communities];
        let mut degree = vec![0.0; communities];
        for node in 0..self.len() {
            let community = partition[node];
            degree[community] += self.degree(node);
            inside[community] += 2.0 * self.loops[node];
            for &(other, weight) in &self.adjacency[node] {
                if partition[other] == community {
                    inside[community] += weight;
                }
            }
        }
        (0..communities)
            .map(|c| inside[c] / total - gamma * (degree[c] / total).powi(2))
            .sum()
    }

    /// Community of every node, numbered by order of first appearance.
    pub fn communities(&self, gamma: f64) -> Vec<usize> {
        let mut membership: Vec<usize> = (0..self.len()).collect();
        let mut level = self.clone();
        loop {
            let (moved, local) = level.local_moving(gamma);
            if !moved {
                break;
            }
            for community in &mut membership {
                *community = local[*community];
            }
            level = level.aggregate(&local);
        }
        renumber(&membership)
    }

    /// One pass of node moves; returns whether anything moved and the renumbered communities.
    fn local_moving(&self, gamma: f64) -> (bool, Vec<usize>) {
        let total = self.total_degree();
        let mut community: Vec<usize> = (0..self.len()).collect();
        if total == 0.0 {
            return (false, community);
        }
        let degree: Vec<f64> = (0..self.len()).map(|node| self.degree(node)).collect();
        let mut community_degree = degree.clone();
        let mut moved_any = false;

        loop {
            let mut moved = false;
            for node in 0..self.len() {
                let current = community[node];
                let mut links: Vec<(usize, f64)> = Vec::new();
                for &(other, weight) in &self.adjacency[node] {
                    let target = community[other];
                    match links.iter_mut().find(|(c, _)| *c == target) {
                        Some((_, sum)) => *sum += weight,
                        None => links.push((target, weight)),
                    }
                }

                community_degree[current] -= degree[node];
                let gain = |target: usize, link: f64| {
                    link - gamma * community_degree[target] * degree[node] / total
                };
                let stay = links
                    .iter()
                    .find(|(c, _)| *c == current)
                    .map_or(0.0, |(_, w)| *w);
                let mut best = (current, gain(current, stay));
                for &(target, link) in &links {
                    let candidate = gain(target, link);
                    if candidate > best.1 + 1e-12
                        || (candidate > best.1 - 1e-12 && target < best.0 && target != current)
                    {
                        best = (target, candidate);
                    }
                }
                community_degree[best.0] += degree[node];
                if best.0 != current {
                    community[node] = best.0;
                    moved = true;
                    moved_any = true;
                }
            }
            if !moved {
                break;
            }
        }
        (moved_any, renumber(&community))
    }

    /// The graph whose nodes are the communities of `partition`.
    fn aggregate(&self, partition: &[usize]) -> Self {
        let communities = partition.iter().max().map_or(0, |max| max + 1);
        let mut merged = Self::new(communities);
        for node in 0..self.len() {
            merged.loops[partition[node]] += self.loops[node];
            for &(other, weight) in &self.adjacency[node] {
                if node < other {
                    merged.add_edge(partition[node], partition[other], weight);
                }
            }
        }
        merged
    }
}

/// Renumbers communities by order of first appearance.
fn renumber(partition: &[usize]) -> Vec<usize> {
    let mut seen: Vec<usize> = Vec::new();
    partition
        .iter()
        .map(|community| match seen.iter().position(|s| s == community) {
            Some(index) => index,
            None => {
                seen.push(*community);
                seen.len() - 1
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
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
}
