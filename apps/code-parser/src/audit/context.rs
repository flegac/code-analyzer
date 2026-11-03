//! What the rules look at: the graph indexed by who uses whom, what holds what, and the clusters of the nodes.

use std::cell::OnceCell;
use std::collections::HashMap;

use super::louvain::WeightedGraph;
use crate::graph::{CodeGraph, Edge, EdgeKind, Node, NodeKind, Origin};

pub struct Context<'g> {
    pub graph: &'g CodeGraph,
    active: Vec<bool>,
    index: HashMap<&'g str, usize>,
    /// The links that are a use (not the hierarchy), between nodes of the audit, by index in `graph.edges`.
    uses: Vec<usize>,
    out: Vec<Vec<usize>>,
    inn: Vec<Vec<usize>>,
    members: Vec<usize>,
    clusters: OnceCell<Vec<Option<usize>>>,
}

impl<'g> Context<'g> {
    /// `external`: whether the nodes of libraries are part of the audit (they are left out by default: nobody owns them).
    pub fn new(graph: &'g CodeGraph, external: bool) -> Self {
        let active: Vec<bool> = graph
            .nodes
            .iter()
            .map(|node| external || node.origin != Origin::External)
            .collect();
        let index: HashMap<&str, usize> = graph
            .nodes
            .iter()
            .enumerate()
            .map(|(position, node)| (node.id.as_str(), position))
            .collect();
        let mut members = vec![0; graph.nodes.len()];
        for node in &graph.nodes {
            if let Some(&parent) = node.parent.as_deref().and_then(|parent| index.get(parent)) {
                members[parent] += 1;
            }
        }
        let mut uses = Vec::new();
        let mut out = vec![Vec::new(); graph.nodes.len()];
        let mut inn = vec![Vec::new(); graph.nodes.len()];
        for (position, edge) in graph.edges.iter().enumerate() {
            if edge.kind == EdgeKind::Contains {
                continue;
            }
            let (Some(&source), Some(&target)) = (
                index.get(edge.source.as_str()),
                index.get(edge.target.as_str()),
            ) else {
                continue;
            };
            if !active[source] || !active[target] {
                continue;
            }
            uses.push(position);
            out[source].push(position);
            inn[target].push(position);
        }
        Self {
            graph,
            active,
            index,
            uses,
            out,
            inn,
            members,
            clusters: OnceCell::new(),
        }
    }

    pub fn node(&self, position: usize) -> &Node {
        &self.graph.nodes[position]
    }

    /// The positions of the nodes of the audit.
    pub fn nodes(&self) -> impl Iterator<Item = usize> + '_ {
        (0..self.graph.nodes.len()).filter(|&position| self.active[position])
    }

    pub fn position(&self, id: &str) -> Option<usize> {
        self.index.get(id).copied()
    }

    pub fn uses(&self) -> impl Iterator<Item = &Edge> + '_ {
        self.uses
            .iter()
            .map(|&position| &self.graph.edges[position])
    }

    pub fn out(&self, node: usize, kinds: &[EdgeKind]) -> impl Iterator<Item = &Edge> + '_ {
        let kinds = kinds.to_vec();
        self.out[node]
            .iter()
            .map(|&position| &self.graph.edges[position])
            .filter(move |edge| kinds.is_empty() || kinds.contains(&edge.kind))
    }

    pub fn inn(&self, node: usize, kinds: &[EdgeKind]) -> impl Iterator<Item = &Edge> + '_ {
        let kinds = kinds.to_vec();
        self.inn[node]
            .iter()
            .map(|&position| &self.graph.edges[position])
            .filter(move |edge| kinds.is_empty() || kinds.contains(&edge.kind))
    }

    /// How many nodes the node holds, one level down.
    pub fn held(&self, node: usize) -> usize {
        self.members[node]
    }

    pub fn kind(&self, node: usize) -> NodeKind {
        self.graph.nodes[node].kind
    }

    pub fn is_data(&self, node: usize) -> bool {
        self.kind(node).is_data()
    }

    pub fn is_operation(&self, node: usize) -> bool {
        self.kind(node).is_transformation()
    }

    pub fn is_structure(&self, node: usize) -> bool {
        matches!(self.kind(node), NodeKind::Package | NodeKind::Module)
    }

    /// The cluster of a node, by number (communities of the uses, the biggest first); none for a node no use reaches.
    pub fn cluster(&self, node: usize) -> Option<usize> {
        self.clusters.get_or_init(|| self.communities())[node]
    }

    fn communities(&self) -> Vec<Option<usize>> {
        let mut linked = vec![None; self.graph.nodes.len()];
        let mut count = 0;
        for edge in self.uses() {
            for end in [&edge.source, &edge.target] {
                if let Some(&position) = self.index.get(end.as_str())
                    && linked[position].is_none()
                {
                    linked[position] = Some(0);
                }
            }
        }
        // numbered in the order of the nodes, as the viewer does, so the two agree on the clusters
        for slot in linked.iter_mut().flatten() {
            *slot = count;
            count += 1;
        }
        let mut graph = WeightedGraph::new(count);
        for edge in self.uses() {
            if let (Some(&source), Some(&target)) = (
                self.index.get(edge.source.as_str()),
                self.index.get(edge.target.as_str()),
            ) && let (Some(a), Some(b)) = (linked[source], linked[target])
            {
                graph.add_edge(a, b, f64::from(edge.count));
            }
        }
        let partition = graph.communities(1.0);
        let mut sizes = vec![0usize; partition.iter().max().map_or(0, |max| max + 1)];
        for &community in &partition {
            sizes[community] += 1;
        }
        let mut rank: Vec<usize> = (0..sizes.len()).collect();
        rank.sort_by(|&a, &b| sizes[b].cmp(&sizes[a]).then(a.cmp(&b)));
        let position: HashMap<usize, usize> = rank
            .iter()
            .enumerate()
            .map(|(place, &community)| (community, place + 1))
            .collect();
        linked
            .iter()
            .map(|slot| slot.map(|a| position[&partition[a]]))
            .collect()
    }
}
