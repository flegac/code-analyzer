//! Building a graph piece by piece, and dating it.

use super::*;

/// Accumulates nodes and edges; duplicates are folded, output order is deterministic.
#[derive(Debug, Default)]
pub struct GraphBuilder {
    pub(super) nodes: BTreeMap<String, Node>,
    pub(super) edges: BTreeMap<(String, String, EdgeKind), (u32, Confidence)>,
}

impl GraphBuilder {
    /// Adds a node; the first definition of an id wins.
    pub fn add_node(&mut self, node: Node) {
        self.nodes.entry(node.id.clone()).or_insert(node);
    }

    pub fn has_node(&self, id: &str) -> bool {
        self.nodes.contains_key(id)
    }

    pub fn node_kind(&self, id: &str) -> Option<NodeKind> {
        self.nodes.get(id).map(|node| node.kind)
    }

    /// Adds an edge between two existing nodes; self links are dropped.
    /// An exact occurrence upgrades a heuristic edge, never the other way round.
    pub fn add_edge(&mut self, source: &str, target: &str, kind: EdgeKind, confidence: Confidence) {
        if source == target || !self.has_node(source) || !self.has_node(target) {
            return;
        }
        let entry = self
            .edges
            .entry((source.to_owned(), target.to_owned(), kind))
            .or_insert((0, confidence));
        entry.0 += 1;
        if confidence == Confidence::Exact {
            entry.1 = Confidence::Exact;
        }
    }

    pub fn node_count(&self) -> usize {
        self.nodes.len()
    }

    pub fn edge_count(&self) -> usize {
        self.edges.len()
    }

    pub fn finish(self, meta: Meta) -> CodeGraph {
        CodeGraph {
            schema: SCHEMA.to_owned(),
            meta,
            nodes: self.nodes.into_values().collect(),
            edges: self
                .edges
                .into_iter()
                .map(|((source, target, kind), (count, confidence))| Edge {
                    source,
                    target,
                    kind,
                    count,
                    confidence,
                })
                .collect(),
            views: default_views(),
        }
    }
}

/// Formats Unix seconds as an RFC 3339 UTC timestamp.
pub fn rfc3339_utc(seconds: u64) -> String {
    let days = i64::try_from(seconds / 86_400).unwrap_or(0);
    let rest = seconds % 86_400;
    let shifted = days + 719_468;
    let era = shifted.div_euclid(146_097);
    let day_of_era = shifted.rem_euclid(146_097);
    let year_of_era =
        (day_of_era - day_of_era / 1_460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let month_index = (5 * day_of_year + 2) / 153;
    let day = day_of_year - (153 * month_index + 2) / 5 + 1;
    let month = if month_index < 10 {
        month_index + 3
    } else {
        month_index - 9
    };
    let year = year_of_era + era * 400 + i64::from(month <= 2);
    format!(
        "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}Z",
        rest / 3_600,
        rest % 3_600 / 60,
        rest % 60
    )
}
