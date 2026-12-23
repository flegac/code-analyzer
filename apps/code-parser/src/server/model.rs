//! What the layers of the server share: the entries of the catalogue, where a project's code lives, and the errors of
//! the stores. No behaviour of its own, and no dependency on any other layer.

mod access;

pub use self::access::*;

use std::fmt;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::graph::{CodeGraph, FORMAT_REVISION};

pub const GRAPH_SCHEMA: &str = crate::graph::SCHEMA;
/// The largest source file a parse of a project reads.
pub const MAX_SIZE_BYTES: u64 = 1024 * 1024;
const MAX_NAME_LEN: usize = 64;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogEntry {
    pub id: String,
    pub name: String,
    pub languages: Vec<String>,
    pub nodes: usize,
    pub edges: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub generated_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub revision: Option<String>,
    /// The graph was made by an older parser: it is parsed again before it is served.
    pub stale: bool,
    /// Being parsed again right now.
    pub refreshing: bool,
    /// What the graph is a graph of, `None` for code (see [`crate::graph::Meta::domain`]).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub domain: Option<String>,
}

impl CatalogEntry {
    /// The entry of a graph document, `None` when it is not a graph at all. A graph written by an older parser is
    /// described all the same, as stale.
    pub fn from_document(id: &str, graph: &Value) -> Option<Self> {
        let graph = graph.as_object()?;
        if graph.get("schema").and_then(Value::as_str) != Some(GRAPH_SCHEMA) {
            return None;
        }
        let (Some(Value::Array(nodes)), Some(Value::Array(edges))) =
            (graph.get("nodes"), graph.get("edges"))
        else {
            return None;
        };
        let meta = graph.get("meta").and_then(Value::as_object);
        let text = |key: &str| {
            meta.and_then(|meta| meta.get(key))
                .and_then(Value::as_str)
                .map(str::to_owned)
        };
        let languages = meta
            .and_then(|meta| meta.get("languages"))
            .and_then(Value::as_array)
            .map(|items| {
                items
                    .iter()
                    .filter_map(Value::as_str)
                    .map(str::to_owned)
                    .collect()
            })
            .unwrap_or_default();
        let format = meta
            .and_then(|meta| meta.get("format"))
            .and_then(Value::as_u64)
            .unwrap_or(0);
        Some(Self {
            name: text("name").unwrap_or_else(|| id.to_owned()),
            id: id.to_owned(),
            languages,
            nodes: nodes.len(),
            edges: edges.len(),
            generated_at: text("generatedAt"),
            revision: text("revision"),
            stale: format < u64::from(FORMAT_REVISION),
            refreshing: false,
            domain: text("domain"),
        })
    }

    /// The entry of a graph the parser has just made: it is in the current format.
    pub fn of_graph(id: &str, graph: &CodeGraph) -> Self {
        Self {
            id: id.to_owned(),
            name: graph.meta.name.clone(),
            languages: graph.meta.languages.clone(),
            nodes: graph.nodes.len(),
            edges: graph.edges.len(),
            generated_at: Some(graph.meta.generated_at.clone()).filter(|text| !text.is_empty()),
            revision: graph.meta.revision.clone(),
            stale: graph.meta.format < FORMAT_REVISION,
            refreshing: false,
            domain: graph.meta.domain.clone(),
        }
    }
}

/// Where the code of a project lives and how it is parsed: what a live session needs to open it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ProjectSource {
    pub root: String,
    #[serde(default)]
    pub langs: Vec<String>,
    #[serde(default)]
    pub exclude: Vec<String>,
    #[serde(default = "ProjectSource::gitignore_by_default")]
    pub gitignore: bool,
    /// The git repository the project was fetched from, for a project that has no folder of its own.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub git: Option<String>,
    /// The branch or tag fetched, when one was asked for.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reference: Option<String>,
    /// The database the data model was read from, without its password: such a project has no code.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub database: Option<String>,
    /// Whether the repository may be fetched from a private address: whoever imported it was trusted to.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub private_network: bool,
}

impl ProjectSource {
    fn gitignore_by_default() -> bool {
        true
    }

    /// A source known only by its folder, parsed with the defaults.
    pub fn of_folder(root: String) -> Self {
        Self {
            root,
            langs: Vec::new(),
            exclude: Vec::new(),
            gitignore: true,
            git: None,
            reference: None,
            database: None,
            private_network: false,
        }
    }
}

/// What can go wrong with a project, whatever store holds it.
#[derive(Debug, PartialEq, Eq)]
pub enum ProjectError {
    InvalidName(String),
    NotFound(String),
    /// The store could not read or write, or what it holds is unusable.
    Storage(String),
}

impl fmt::Display for ProjectError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidName(name) => write!(formatter, "{name:?} is not a valid project name"),
            Self::NotFound(name) => write!(formatter, "unknown project {name:?}"),
            Self::Storage(message) => formatter.write_str(message),
        }
    }
}

impl std::error::Error for ProjectError {}

/// What can go wrong with a catalogue of documents (placements, filters, styles), whatever store holds it.
#[derive(Debug, PartialEq, Eq)]
pub enum DocumentError {
    InvalidName(String),
    NotFound(String),
    /// Not a document the viewer can use: for yaml, not yaml or not a mapping with a `name`.
    Invalid(String),
    Io(String),
}

impl fmt::Display for DocumentError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidName(name) => write!(formatter, "{name:?} is not a valid name"),
            Self::NotFound(name) => write!(formatter, "unknown entry {name:?}"),
            Self::Invalid(message) | Self::Io(message) => formatter.write_str(message),
        }
    }
}

impl std::error::Error for DocumentError {}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
/// The summary of one document of a catalogue.
pub struct DocumentSummary {
    pub id: String,
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    /// The kind of project the document is made for (`database`), `None` for code.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub domain: Option<String>,
}

/// Names of projects and of catalogue entries are plain names: no separator, no leading dot.
pub fn is_valid_name(name: &str) -> bool {
    let mut chars = name.chars();
    name.len() <= MAX_NAME_LEN
        && chars
            .next()
            .is_some_and(|first| first.is_ascii_alphanumeric())
        && chars.all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_are_plain_folder_names() {
        for valid in ["demo", "a.b_c-d", "7zip"] {
            assert!(is_valid_name(valid), "{valid}");
        }
        let too_long = "x".repeat(65);
        for invalid in ["", ".hidden", "../x", "a/b", "a b", too_long.as_str()] {
            assert!(!is_valid_name(invalid), "{invalid}");
        }
    }
}

/// Why a language plugin could not be added, read, kept or removed.
#[derive(Debug)]
pub enum PluginsError {
    /// The plugin itself: invalid, unknown or clashing with another.
    Plugin(crate::lang::PluginError),
    /// The archive is not a readable plugin archive.
    Archive(String),
    /// The plugin was uploaded under an id that is not the one of its manifest.
    IdMismatch {
        expected: String,
        found: String,
    },
    Storage(String),
}

impl fmt::Display for PluginsError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Plugin(error) => error.fmt(f),
            Self::Archive(reason) => write!(f, "plugin archive: {reason}"),
            Self::IdMismatch { expected, found } => {
                write!(f, "the plugin is {found:?}, not {expected:?}")
            }
            Self::Storage(reason) => write!(f, "plugin storage: {reason}"),
        }
    }
}

impl std::error::Error for PluginsError {}

impl From<crate::lang::PluginError> for PluginsError {
    fn from(error: crate::lang::PluginError) -> Self {
        Self::Plugin(error)
    }
}
