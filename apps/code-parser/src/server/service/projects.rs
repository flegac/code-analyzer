//! What the viewer asks of a project: its graph in the current format, its audits, its config, its documents.

use std::sync::Arc;

use super::library::Library;
use super::live::Live;
use super::refresh::Refresher;
use crate::audit::{AuditOptions, DigestOptions, Notion, audit, digest};
use crate::graph::CodeGraph;
use crate::server::model::{CatalogEntry, ProjectError};
use crate::server::port::ProjectFiles;
use serde_json::{Map, Value};

/// The use cases around one project; the HTTP layer maps them to routes and knows nothing else.
#[derive(Clone)]
pub struct ProjectService {
    library: Library,
    files: Arc<dyn ProjectFiles>,
    refresher: Refresher,
    live: Live,
}

impl ProjectService {
    pub fn new(
        library: Library,
        files: Arc<dyn ProjectFiles>,
        refresher: Refresher,
        live: Live,
    ) -> Self {
        Self {
            library,
            files,
            refresher,
            live,
        }
    }

    /// The catalogue. A project made by an older parser is parsed again in the background, and listed as refreshing.
    pub fn list(&self) -> Vec<CatalogEntry> {
        self.refresher.refresh_stale_in_background();
        let mut entries = self.library.list();
        for entry in &mut entries {
            entry.refreshing = self.refresher.is_running(&entry.id);
        }
        entries
    }

    pub fn entry(&self, name: &str) -> Result<CatalogEntry, ProjectError> {
        self.library.entry(name)
    }

    /// The graph document; one made by an older parser is parsed again first, so it is never served in an old format.
    pub fn graph_document(&self, name: &str) -> Result<Vec<u8>, ProjectError> {
        self.fresh_graph_document(name)
    }

    /// The problem report of a project: what the rules of a notion find wrong in its graph.
    pub fn problems(
        &self,
        name: &str,
        notion: Notion,
        external: bool,
    ) -> Result<Vec<u8>, ProjectError> {
        let graph = self.fresh_graph(name)?;
        let report = audit(
            &graph,
            notion,
            AuditOptions {
                external,
                ..AuditOptions::default()
            },
        );
        serialise(&report)
    }

    /// The audits of every notion as one digest (a `problem-digest/1`).
    pub fn report(
        &self,
        name: &str,
        options: DigestOptions,
        external: bool,
    ) -> Result<Vec<u8>, ProjectError> {
        let graph = self.fresh_graph(name)?;
        let reports: Vec<_> = Notion::ALL
            .into_iter()
            .map(|notion| {
                audit(
                    &graph,
                    notion,
                    AuditOptions {
                        external,
                        ..AuditOptions::default()
                    },
                )
            })
            .collect();
        serialise(&digest(&graph, &reports, options))
    }

    pub fn config(&self, name: &str) -> Result<Map<String, Value>, ProjectError> {
        self.files.config(name)
    }

    pub fn save_config(&self, name: &str, config: &Map<String, Value>) -> Result<(), ProjectError> {
        self.files.save_config(name, config)
    }

    /// A json document kept with the project (such as a preset).
    pub fn document(&self, name: &str, relative: &str) -> Result<Vec<u8>, ProjectError> {
        self.files.document(name, relative)
    }

    /// Removes a project, closing its live session first.
    pub fn delete(&self, name: &str) -> Result<(), ProjectError> {
        self.live.close(name);
        self.library.delete(name)
    }

    fn fresh_graph_document(&self, name: &str) -> Result<Vec<u8>, ProjectError> {
        self.library.entry(name)?;
        if let Err(error) = self.refresher.ensure_fresh(name) {
            eprintln!("could not parse {name} again: {error:#}");
        }
        self.library.graph_document(name)
    }

    fn fresh_graph(&self, name: &str) -> Result<CodeGraph, ProjectError> {
        let bytes = self.fresh_graph_document(name)?;
        serde_json::from_slice(&bytes).map_err(|error| ProjectError::Storage(error.to_string()))
    }
}

fn serialise<T: serde::Serialize>(value: &T) -> Result<Vec<u8>, ProjectError> {
    serde_json::to_vec(value).map_err(|error| ProjectError::Storage(error.to_string()))
}
