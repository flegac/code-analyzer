//! What the layers of the server share: the entries of the catalogue, where a project's code lives, and the errors of
//! the stores. No behaviour of its own, and no dependency on any other layer.

use std::fmt;

use serde::{Deserialize, Serialize};

pub const GRAPH_SCHEMA: &str = crate::graph::SCHEMA;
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
