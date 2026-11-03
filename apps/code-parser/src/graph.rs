//! The `code-graph/3` document (see `docs/graph-format.md`) and a builder producing it deterministically.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

pub const SCHEMA: &str = "code-graph/3";

/// Version of what the parser writes inside the schema: bumped whenever a graph made by an older parser would
/// lack something the viewer relies on (the `project` of a node, say). The server parses such projects again.
pub const FORMAT_REVISION: u32 = 2;

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum NodeKind {
    /// A folder of the source tree.
    Package,
    /// A source file.
    Module,
    Class,
    Interface,
    Enum,
    Field,
    Variable,
    Constant,
    Function,
    Method,
    Symbol,
}

impl NodeKind {
    /// Data nodes are what transformations read and write.
    pub fn is_data(self) -> bool {
        matches!(self, Self::Field | Self::Variable | Self::Constant)
    }

    /// Classes, interfaces and enums: what fields are typed with and what is inherited.
    pub fn is_type(self) -> bool {
        matches!(self, Self::Class | Self::Interface | Self::Enum)
    }

    pub fn is_transformation(self) -> bool {
        matches!(self, Self::Function | Self::Method)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum EdgeKind {
    Contains,
    Imports,
    Calls,
    Reads,
    Writes,
    Extends,
    Implements,
    TypeOf,
}

impl EdgeKind {
    /// The name the document uses.
    pub fn name(self) -> &'static str {
        match self {
            Self::Contains => "contains",
            Self::Imports => "imports",
            Self::Calls => "calls",
            Self::Reads => "reads",
            Self::Writes => "writes",
            Self::Extends => "extends",
            Self::Implements => "implements",
            Self::TypeOf => "type_of",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Confidence {
    Exact,
    Heuristic,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Origin {
    #[default]
    Internal,
    External,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum AttrValue {
    Bool(bool),
    Number(u32),
    Text(String),
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Loc {
    pub file: String,
    pub line: u32,
    pub end_line: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Node {
    pub id: String,
    pub kind: NodeKind,
    pub name: String,
    pub parent: Option<String>,
    #[serde(default, skip_serializing_if = "is_internal")]
    pub origin: Origin,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub loc: Option<Loc>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub attrs: BTreeMap<String, AttrValue>,
}

fn is_internal(origin: &Origin) -> bool {
    *origin == Origin::Internal
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Edge {
    pub source: String,
    pub target: String,
    pub kind: EdgeKind,
    #[serde(default = "one", skip_serializing_if = "is_one")]
    pub count: u32,
    #[serde(default = "exact", skip_serializing_if = "is_exact")]
    pub confidence: Confidence,
}

fn one() -> u32 {
    1
}

fn is_one(count: &u32) -> bool {
    *count == 1
}

fn exact() -> Confidence {
    Confidence::Exact
}

fn is_exact(confidence: &Confidence) -> bool {
    *confidence == Confidence::Exact
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Generator {
    pub name: String,
    pub version: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Meta {
    pub name: String,
    pub languages: Vec<String>,
    pub root: String,
    pub generator: Generator,
    pub generated_at: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub revision: Option<String>,
    /// `FORMAT_REVISION` of the parser that made the graph; 0 for graphs made before it was recorded.
    #[serde(default)]
    pub format: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct View {
    pub name: String,
    pub node_kinds: Vec<NodeKind>,
    pub edge_kinds: Vec<EdgeKind>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CodeGraph {
    pub schema: String,
    pub meta: Meta,
    pub nodes: Vec<Node>,
    pub edges: Vec<Edge>,
    pub views: Vec<View>,
}

/// The views the viewer proposes; the first one is shown by default.
pub fn default_views() -> Vec<View> {
    use EdgeKind::{Calls, Extends, Implements, Imports, Reads, TypeOf, Writes};
    use NodeKind::{
        Class, Constant, Enum, Field, Function, Interface, Method, Module, Package, Variable,
    };
    let every_kind = vec![
        Package, Module, Class, Interface, Enum, Field, Variable, Constant, Function, Method,
    ];
    vec![
        View {
            name: "dependencies".into(),
            node_kinds: vec![Module, Class, Interface, Enum],
            edge_kinds: vec![Imports, Extends, Implements],
        },
        View {
            name: "hierarchy".into(),
            node_kinds: every_kind.clone(),
            edge_kinds: vec![],
        },
        View {
            name: "usage".into(),
            node_kinds: every_kind,
            edge_kinds: vec![Imports, Calls, Reads, Writes, Extends, Implements, TypeOf],
        },
        View {
            name: "data-flow".into(),
            node_kinds: vec![Field, Variable, Constant, Function, Method],
            edge_kinds: vec![Reads, Writes, Calls],
        },
        View {
            name: "calls".into(),
            node_kinds: vec![Class, Interface, Enum, Function, Method],
            edge_kinds: vec![Calls],
        },
        View {
            name: "data-model".into(),
            node_kinds: vec![Class, Interface, Enum, Field, Variable, Constant],
            edge_kinds: vec![TypeOf, Extends, Implements],
        },
    ]
}

/// Accumulates nodes and edges; duplicates are folded, output order is deterministic.
#[derive(Debug, Default)]
pub struct GraphBuilder {
    nodes: BTreeMap<String, Node>,
    edges: BTreeMap<(String, String, EdgeKind), (u32, Confidence)>,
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

#[cfg(test)]
mod tests {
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
}
