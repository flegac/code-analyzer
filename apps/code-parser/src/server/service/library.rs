//! The projects as the services see them: the metadata of the catalogue and the documents kept with each project,
//! held together so that writing a graph also tells the catalogue, whatever technology each one uses.

use std::sync::Arc;

use crate::graph::CodeGraph;
use crate::server::model::{CatalogEntry, ProjectError, ProjectSource};
use crate::server::port::{Catalogue, ProjectFiles};

#[derive(Clone)]
pub struct Library {
    catalogue: Arc<dyn Catalogue>,
    files: Arc<dyn ProjectFiles>,
}

impl Library {
    pub fn new(catalogue: Arc<dyn Catalogue>, files: Arc<dyn ProjectFiles>) -> Self {
        Self { catalogue, files }
    }

    pub fn list(&self) -> Vec<CatalogEntry> {
        self.catalogue.list()
    }

    pub fn entry(&self, name: &str) -> Result<CatalogEntry, ProjectError> {
        self.catalogue.entry(name)
    }

    pub fn source(&self, name: &str) -> Result<Option<ProjectSource>, ProjectError> {
        self.catalogue.source(name)
    }

    pub fn save_source(&self, name: &str, source: &ProjectSource) -> Result<(), ProjectError> {
        self.catalogue.save_source(name, source)
    }

    pub fn graph_document(&self, name: &str) -> Result<Vec<u8>, ProjectError> {
        self.files.graph_document(name)
    }

    /// Writes the graph and records it in the catalogue; says where the graph went.
    pub fn save_graph(&self, name: &str, graph: &CodeGraph) -> Result<String, ProjectError> {
        let target = self.files.save_graph(name, graph)?;
        self.catalogue
            .record(&CatalogEntry::of_graph(name, graph))?;
        Ok(target)
    }

    pub fn delete(&self, name: &str) -> Result<(), ProjectError> {
        self.files.delete(name)?;
        self.catalogue.forget(name)
    }

    /// Brings into the catalogue the projects that have documents but no entry yet (a catalogue just created, or
    /// a technology just chosen); returns how many it found.
    pub fn index_missing(&self) -> usize {
        let mut found = 0;
        for name in self.files.names() {
            if self.catalogue.entry(&name).is_ok() {
                continue;
            }
            let Some(entry) = self
                .files
                .graph_document(&name)
                .ok()
                .and_then(|bytes| serde_json::from_slice(&bytes).ok())
                .and_then(|document| CatalogEntry::from_document(&name, &document))
            else {
                continue;
            };
            let recorded = self.catalogue.record(&entry).is_ok();
            if let Some(source) = self.files.recorded_source(&name) {
                // the code location is lost to the new catalogue otherwise: live editing and re-parsing need it
                let _ = self.catalogue.save_source(&name, &source);
            }
            found += usize::from(recorded);
        }
        found
    }
}

#[cfg(test)]
mod tests {
    use std::fs;

    use super::*;
    use crate::server::adapter::{FileProjects, SqliteCatalogue};

    /// The same project folders behind each catalogue technology.
    fn libraries(data: &std::path::Path) -> Vec<Library> {
        let files = Arc::new(FileProjects::new(data.to_path_buf()));
        vec![
            Library::new(files.clone(), files.clone()),
            Library::new(Arc::new(SqliteCatalogue::in_memory().unwrap()), files),
        ]
    }

    fn old_project(data: &std::path::Path) {
        let directory = data.join("demo");
        fs::create_dir_all(&directory).unwrap();
        let graph = serde_json::json!({
            "schema": crate::server::model::GRAPH_SCHEMA,
            "meta": { "name": "demo", "languages": ["python"], "root": "/code" },
            "nodes": [{ "id": "a" }, { "id": "b" }],
            "edges": [],
        });
        fs::write(directory.join("graph.json"), graph.to_string()).unwrap();
    }

    #[test]
    fn every_catalogue_technology_serves_the_same_projects() {
        let data = tempfile::tempdir().unwrap();
        old_project(data.path());

        for library in libraries(data.path()) {
            library.index_missing();

            let entry = library.entry("demo").unwrap();
            assert_eq!((entry.nodes, entry.edges), (2, 0));
            assert!(entry.stale, "a graph without format is stale");
            assert_eq!(library.list().len(), 1);
            assert_eq!(library.source("demo").unwrap().unwrap().root, "/code");
            assert_eq!(
                library.entry("../x"),
                Err(ProjectError::InvalidName("../x".into()))
            );
        }
    }

    #[test]
    fn saving_a_graph_updates_the_catalogue_and_deleting_forgets_it() {
        let data = tempfile::tempdir().unwrap();
        old_project(data.path());
        let code = tempfile::tempdir().unwrap();
        fs::write(code.path().join("app.py"), "def run():\n    return 1\n").unwrap();
        let (graph, _) = crate::analyze(
            code.path(),
            "demo",
            &crate::Options {
                walk: crate::walk::WalkOptions {
                    owner: None,
                    langs: Vec::new(),
                    excludes: Vec::new(),
                    respect_ignore_files: true,
                    max_bytes: 1 << 20,
                },
                scip: Vec::new(),
            },
        )
        .unwrap();

        for library in libraries(data.path()) {
            library.index_missing();

            library.save_graph("demo", &graph).unwrap();
            let entry = library.entry("demo").unwrap();
            assert!(!entry.stale);
            assert_eq!(entry.nodes, graph.nodes.len());

            library.delete("demo").unwrap();
            assert!(library.entry("demo").is_err());
            old_project(data.path());
        }
    }
}
