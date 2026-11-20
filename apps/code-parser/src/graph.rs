//! The `code-graph/3` document (see `docs/graph-format.md`) and a builder producing it deterministically.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

mod builder;
mod kinds;

pub use self::builder::*;
pub use self::kinds::*;
pub mod vault;

pub const SCHEMA: &str = "code-graph/3";

/// Version of what the parser writes inside the schema: bumped whenever a graph made by an older parser would
/// lack something the viewer relies on (the `project` of a node, say). The server parses such projects again.
pub const FORMAT_REVISION: u32 = 3;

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
    /// What the graph is a graph of: `None` for code, `database` for the data model of a database.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub domain: Option<String>,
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
            name: "structure".into(),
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

#[cfg(test)]
mod tests;
