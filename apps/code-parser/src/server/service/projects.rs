//! What the viewer asks of a project: its graph in the current format, its audits, its config, its documents.

use std::sync::Arc;

use super::library::Library;
use super::live::Live;
use super::refresh::Refresher;
use crate::audit::{AuditOptions, DigestOptions, Lens, audit, digest};
use crate::datamodel::DatabaseUri;
use crate::graph::CodeGraph;
use crate::server::model::{CatalogEntry, ProjectError};
use crate::server::port::{ProjectFiles, Secrets};
use serde_json::{Map, Value};

/// The use cases around one project; the HTTP layer maps them to routes and knows nothing else.
#[derive(Clone)]
pub struct ProjectService {
    library: Library,
    files: Arc<dyn ProjectFiles>,
    refresher: Refresher,
    live: Live,
    secrets: Arc<dyn Secrets>,
}

impl ProjectService {
    pub fn new(
        library: Library,
        files: Arc<dyn ProjectFiles>,
        refresher: Refresher,
        live: Live,
        secrets: Arc<dyn Secrets>,
    ) -> Self {
        Self {
            library,
            files,
            refresher,
            live,
            secrets,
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

    /// The problem report of a project: what the rules of a lens find wrong in its graph.
    pub fn problems(
        &self,
        name: &str,
        lens: Lens,
        external: bool,
    ) -> Result<Vec<u8>, ProjectError> {
        let graph = self.fresh_graph(name)?;
        let report = audit(
            &graph,
            lens,
            AuditOptions {
                external,
                ..AuditOptions::default()
            },
        );
        serialise(&report)
    }

    /// The audits of every lens as one digest (a `problem-digest/1`).
    pub fn report(
        &self,
        name: &str,
        options: DigestOptions,
        external: bool,
    ) -> Result<Vec<u8>, ProjectError> {
        let graph = self.fresh_graph(name)?;
        let reports: Vec<_> = Lens::ALL
            .into_iter()
            .map(|lens| {
                audit(
                    &graph,
                    lens,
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

    /// Removes the projects generated before `limit` (an RFC 3339 date): a space nobody owns does not keep them.
    pub fn expire(&self, limit: &str) {
        for entry in self.library.list() {
            let old = entry
                .generated_at
                .as_deref()
                .is_some_and(|generated| generated < limit);
            if old && let Err(error) = self.delete(&entry.id) {
                tracing::warn!("could not remove the expired {}: {error}", entry.id);
            }
        }
    }

    /// Removes a project, closing its live session first, and forgets the login of its database when no other project
    /// reads the same one.
    pub fn delete(&self, name: &str) -> Result<(), ProjectError> {
        self.live.close(name);
        let database = self.database_of(name);
        self.library.delete(name)?;
        if let Some(address) = database
            && !self
                .library
                .list()
                .iter()
                .any(|entry| self.database_of(&entry.id).as_deref() == Some(&address))
        {
            self.secrets.delete(&address);
        }
        Ok(())
    }

    /// The address of the database a project reads, without its user and password, as the login is stored under it.
    fn database_of(&self, name: &str) -> Option<String> {
        let address = self.library.source(name).ok()??.database?;
        DatabaseUri::parse(&address, None, None)
            .ok()
            .map(|uri| uri.public())
    }

    fn fresh_graph_document(&self, name: &str) -> Result<Vec<u8>, ProjectError> {
        self.library.entry(name)?;
        if let Err(error) = self.refresher.ensure_fresh(name) {
            tracing::warn!("could not parse {name} again: {error:#}");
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
