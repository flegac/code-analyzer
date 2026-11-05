//! Where the server keeps what it remembers. Each kind of memory is a trait, so that the services depend on what is
//! stored and not on how: today everything is files, and the metadata of the projects (the catalogue) is what a
//! database would hold best.

mod files;
mod yaml;

use serde_json::{Map, Value};

use super::model::{CatalogEntry, ProjectError, ProjectSource};
use crate::graph::CodeGraph;

pub use files::FileProjects;
pub use yaml::{
    FILTER_SEEDS, LAYOUT_SEEDS, PROFILE_SEEDS, Seed, YamlError, YamlStore, YamlSummary,
};

/// The metadata of the projects: what the catalogue lists and what a live session needs to open one.
pub trait Catalogue: Send + Sync {
    /// Every project, the most recently generated first.
    fn list(&self) -> Vec<CatalogEntry>;

    fn entry(&self, name: &str) -> Result<CatalogEntry, ProjectError>;

    /// Where the code of the project is, `None` when it is not known.
    fn source(&self, name: &str) -> Result<Option<ProjectSource>, ProjectError>;

    fn save_source(&self, name: &str, source: &ProjectSource) -> Result<(), ProjectError>;

    /// Drops what is known of a project that is removed.
    fn forget(&self, name: &str) -> Result<(), ProjectError>;
}

/// The documents of the projects: their graphs, their configs and the other json files kept with them.
pub trait ProjectFiles: Send + Sync {
    fn graph_document(&self, name: &str) -> Result<Vec<u8>, ProjectError>;

    /// Stores the graph and says where.
    fn save_graph(&self, name: &str, graph: &CodeGraph) -> Result<String, ProjectError>;

    fn config(&self, name: &str) -> Result<Map<String, Value>, ProjectError>;

    fn save_config(&self, name: &str, config: &Map<String, Value>) -> Result<(), ProjectError>;

    /// A json document of the project, never outside its folder.
    fn document(&self, name: &str, relative: &str) -> Result<Vec<u8>, ProjectError>;

    fn delete(&self, name: &str) -> Result<(), ProjectError>;
}

/// A catalogue of named yaml documents (placements, filters, styles).
pub trait DocumentStore: Send + Sync {
    fn list(&self) -> Vec<YamlSummary>;
    fn read(&self, id: &str) -> Result<Value, YamlError>;
    fn read_text(&self, id: &str) -> Result<String, YamlError>;
    /// Stores the yaml text as it is, comments included, after checking it is a document the viewer can use.
    fn write_text(&self, id: &str, text: &str) -> Result<(), YamlError>;
    /// Stores a document given as json (a comment-free yaml is written).
    fn write(&self, id: &str, document: &Value) -> Result<(), YamlError>;
    fn delete(&self, id: &str) -> Result<(), YamlError>;
}
