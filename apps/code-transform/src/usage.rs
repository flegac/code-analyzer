//! Who uses which data: the bipartite relation between transformations and data nodes of a graph.

use std::collections::{BTreeMap, HashMap};

use code_parser::graph::{CodeGraph, Confidence, EdgeKind, Origin};

use crate::louvain::WeightedGraph;

#[derive(Debug, Clone, Copy)]
pub struct UsageOptions {
    /// Weight of one write relative to one read.
    pub write_weight: f64,
    /// Ignore accesses matched by name only.
    pub exact_only: bool,
}

impl Default for UsageOptions {
    fn default() -> Self {
        Self {
            write_weight: 2.0,
            exact_only: false,
        }
    }
}

/// Data nodes (fields, variables), transformations (functions, methods) and how much each uses each.
#[derive(Debug, Clone, Default)]
pub struct Usage {
    /// Ids of the data nodes.
    pub data: Vec<String>,
    /// Group each data node belongs to today: its type for a field, its module for a variable.
    pub current_group: Vec<String>,
    /// Ids of the transformations.
    pub transformations: Vec<String>,
    /// For each data node, the transformations using it and the weight of the use, sorted.
    pub used_by: Vec<Vec<(usize, f64)>>,
    /// For each transformation, the data it uses and the weight, sorted.
    pub uses: Vec<Vec<(usize, f64)>>,
}

impl Usage {
    pub fn from_graph(graph: &CodeGraph, options: UsageOptions) -> Self {
        let mut usage = Self::default();
        let mut data_index: HashMap<&str, usize> = HashMap::new();
        let mut transformation_index: HashMap<&str, usize> = HashMap::new();

        for node in graph
            .nodes
            .iter()
            .filter(|node| node.origin == Origin::Internal)
        {
            if node.kind.is_data() {
                data_index.insert(&node.id, usage.data.len());
                usage.data.push(node.id.clone());
                usage
                    .current_group
                    .push(node.parent.clone().unwrap_or_default());
            } else if node.kind.is_transformation() {
                transformation_index.insert(&node.id, usage.transformations.len());
                usage.transformations.push(node.id.clone());
            }
        }

        let mut weights: BTreeMap<(usize, usize), f64> = BTreeMap::new();
        for edge in &graph.edges {
            let weight = match edge.kind {
                EdgeKind::Reads => 1.0,
                EdgeKind::Writes => options.write_weight,
                _ => continue,
            };
            if options.exact_only && edge.confidence == Confidence::Heuristic {
                continue;
            }
            let (Some(&transformation), Some(&data)) = (
                transformation_index.get(edge.source.as_str()),
                data_index.get(edge.target.as_str()),
            ) else {
                continue;
            };
            *weights.entry((data, transformation)).or_default() += weight * f64::from(edge.count);
        }

        usage.used_by = vec![Vec::new(); usage.data.len()];
        usage.uses = vec![Vec::new(); usage.transformations.len()];
        for ((data, transformation), weight) in weights {
            usage.used_by[data].push((transformation, weight));
            usage.uses[transformation].push((data, weight));
        }
        usage
    }

    /// Data that no transformation reads or writes.
    pub fn unused(&self) -> Vec<usize> {
        (0..self.data.len())
            .filter(|&data| self.used_by[data].is_empty())
            .collect()
    }

    /// Graph linking data used by the same transformations; the weight is the cosine similarity
    /// of their usage vectors, edges below `min_similarity` are dropped.
    pub fn similarity_graph(&self, min_similarity: f64) -> WeightedGraph {
        let norms: Vec<f64> = self
            .used_by
            .iter()
            .map(|row| row.iter().map(|(_, w)| w * w).sum::<f64>().sqrt())
            .collect();

        let mut dots: BTreeMap<(usize, usize), f64> = BTreeMap::new();
        for row in &self.uses {
            for (i, &(a, wa)) in row.iter().enumerate() {
                for &(b, wb) in &row[i + 1..] {
                    *dots.entry((a, b)).or_default() += wa * wb;
                }
            }
        }

        let mut graph = WeightedGraph::new(self.data.len());
        for ((a, b), dot) in dots {
            let similarity = dot / (norms[a] * norms[b]);
            if similarity >= min_similarity {
                graph.add_edge(a, b, similarity);
            }
        }
        graph
    }
}

#[cfg(test)]
pub(crate) mod fixtures {
    use std::collections::BTreeMap;

    use code_parser::graph::{
        CodeGraph, Confidence, Edge, EdgeKind, Generator, Meta, Node, NodeKind, Origin, SCHEMA,
    };

    pub fn node(id: &str, kind: NodeKind, parent: Option<&str>) -> Node {
        Node {
            id: id.to_owned(),
            kind,
            name: id.rsplit(['/', ':']).next().unwrap_or(id).to_owned(),
            parent: parent.map(str::to_owned),
            origin: Origin::Internal,
            loc: None,
            attrs: BTreeMap::new(),
        }
    }

    pub fn edge(source: &str, target: &str, kind: EdgeKind) -> Edge {
        Edge {
            source: source.to_owned(),
            target: target.to_owned(),
            kind,
            count: 1,
            confidence: Confidence::Exact,
        }
    }

    /// One type holding two unrelated clusters of fields: position (x, y) and style (color, width).
    pub fn graph() -> CodeGraph {
        let t = "m::Shape";
        let nodes = vec![
            node("m", NodeKind::Module, None),
            node(t, NodeKind::Class, Some("m")),
            node("m::Shape/x", NodeKind::Field, Some(t)),
            node("m::Shape/y", NodeKind::Field, Some(t)),
            node("m::Shape/color", NodeKind::Field, Some(t)),
            node("m::Shape/width", NodeKind::Field, Some(t)),
            node("m::Shape/unused", NodeKind::Field, Some(t)),
            node("m::Shape/move_to", NodeKind::Method, Some(t)),
            node("m::Shape/distance", NodeKind::Method, Some(t)),
            node("m::Shape/paint", NodeKind::Method, Some(t)),
            node("m::Shape/outline", NodeKind::Method, Some(t)),
            node("m::main", NodeKind::Function, Some("m")),
        ];
        let edges = vec![
            edge("m::Shape/move_to", "m::Shape/x", EdgeKind::Writes),
            edge("m::Shape/move_to", "m::Shape/y", EdgeKind::Writes),
            edge("m::Shape/distance", "m::Shape/x", EdgeKind::Reads),
            edge("m::Shape/distance", "m::Shape/y", EdgeKind::Reads),
            edge("m::Shape/paint", "m::Shape/color", EdgeKind::Reads),
            edge("m::Shape/paint", "m::Shape/width", EdgeKind::Reads),
            edge("m::Shape/outline", "m::Shape/color", EdgeKind::Reads),
            edge("m::Shape/outline", "m::Shape/width", EdgeKind::Reads),
            edge("m::main", "m::Shape/move_to", EdgeKind::Calls),
            edge("m::main", "m::Shape/paint", EdgeKind::Calls),
        ];
        CodeGraph {
            schema: SCHEMA.to_owned(),
            meta: Meta {
                name: "shapes".into(),
                languages: vec!["python".into()],
                root: ".".into(),
                generator: Generator {
                    name: "test".into(),
                    version: "0".into(),
                },
                generated_at: String::new(),
                revision: None,
                format: 0,
            },
            nodes,
            edges,
            views: Vec::new(),
        }
    }
}

#[cfg(test)]
mod tests {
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
}
