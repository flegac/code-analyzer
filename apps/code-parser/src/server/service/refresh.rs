//! Keeps the projects of the catalogue in the format the viewer expects: a graph made by an older parser is parsed
//! again, from the folder it came from, the first time it is asked for.

use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use anyhow::{Context, Result, bail};

use super::library::Library;
use super::live::Live;
use crate::lang::Registry;
use crate::server::model::{MAX_SIZE_BYTES, ProjectError};
use crate::walk::WalkOptions;
use crate::{Options, analyze};

#[derive(Clone)]
pub struct Refresher {
    library: Library,
    live: Live,
    /// The space whose languages apply.
    owner: Option<String>,
    /// One lock per project: whoever comes second waits for the parse of the first, then finds it fresh.
    locks: Arc<Mutex<HashMap<String, Arc<Mutex<()>>>>>,
    running: Arc<Mutex<HashSet<String>>>,
}

impl Refresher {
    pub fn new(library: Library, live: Live, owner: Option<String>) -> Self {
        Self {
            library,
            live,
            owner,
            locks: Arc::default(),
            running: Arc::default(),
        }
    }

    /// Whether the project is being parsed again.
    pub fn is_running(&self, name: &str) -> bool {
        lock(&self.running).contains(name)
    }

    /// Parses the project again if its graph is older than the parser; true when it did.
    /// A project whose folder is gone stays as it is.
    pub fn ensure_fresh(&self, name: &str) -> Result<bool> {
        let project_lock = Arc::clone(lock(&self.locks).entry(name.to_owned()).or_default());
        let _turn = lock(&project_lock);

        let entry = match self.library.entry(name) {
            Ok(entry) => entry,
            Err(ProjectError::NotFound(_)) => return Ok(false),
            Err(error) => return Err(error.into()),
        };
        if !entry.stale {
            return Ok(false);
        }

        lock(&self.running).insert(name.to_owned());
        let outcome = self.reparse(name);
        lock(&self.running).remove(name);
        outcome.map(|()| true)
    }

    /// Parses again, on a thread of their own, every project that needs it.
    pub fn refresh_stale_in_background(&self) {
        for entry in self.library.list().into_iter().filter(|entry| entry.stale) {
            if self.is_running(&entry.id) {
                continue;
            }
            let refresher = self.clone();
            std::thread::spawn(move || {
                if let Err(error) = refresher.ensure_fresh(&entry.id) {
                    tracing::warn!("could not parse {} again: {error:#}", entry.id);
                }
            });
        }
    }

    fn reparse(&self, name: &str) -> Result<()> {
        let Some(source) = self.library.source(name)? else {
            bail!("the folder of the project is not recorded");
        };
        if let Some(database) = &source.database {
            bail!(
                "the data model of {database} is read again from the viewer, which asks for its password"
            );
        }
        let root = PathBuf::from(&source.root);
        if !root.is_dir() {
            bail!("{} is no longer there", root.display());
        }
        let langs = source
            .langs
            .iter()
            .map(|lang| {
                Registry::find(self.owner.as_deref(), lang)
                    .with_context(|| format!("unknown language {lang:?}"))
            })
            .collect::<Result<Vec<_>>>()?;
        let options = Options {
            walk: WalkOptions {
                owner: self.owner.clone(),
                langs,
                excludes: source.exclude.clone(),
                respect_ignore_files: source.gitignore,
                max_bytes: MAX_SIZE_BYTES,
            },
            scip: Vec::new(),
        };

        let (graph, _) = analyze(&root, name, &options)?;
        self.library
            .save_graph(name, &graph)
            .context("writing the graph")?;
        self.library.save_source(name, &source)?;
        self.live.close(name);
        Ok(())
    }
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

#[cfg(test)]
mod tests {
    use std::fs;

    use super::*;
    use crate::server::adapter::FileProjects;
    use crate::server::port::Catalogue;

    /// A project in the catalogue whose graph has no format, made from one Python file.
    fn old_project() -> (tempfile::TempDir, tempfile::TempDir, Refresher) {
        let data = tempfile::tempdir().unwrap();
        let code = tempfile::tempdir().unwrap();
        fs::write(code.path().join("app.py"), "def run():\n    return 1\n").unwrap();

        let directory = data.path().join("demo");
        fs::create_dir_all(&directory).unwrap();
        let graph = serde_json::json!({
            "schema": crate::server::model::GRAPH_SCHEMA,
            "meta": { "name": "demo", "languages": ["python"], "root": code.path().to_string_lossy() },
            "nodes": [{ "id": "old" }],
            "edges": [],
        });
        fs::write(directory.join("graph.json"), graph.to_string()).unwrap();

        let projects = Arc::new(FileProjects::new(data.path().to_path_buf()));
        let library = Library::new(projects.clone(), projects);
        let live = Live::new(library.clone());
        let refresher = Refresher::new(library, live, None);
        (data, code, refresher)
    }

    fn entry(data: &tempfile::TempDir) -> crate::server::model::CatalogEntry {
        FileProjects::new(data.path().to_path_buf())
            .entry("demo")
            .unwrap()
    }

    #[test]
    fn a_graph_without_format_is_stale() {
        let (data, _code, _refresher) = old_project();
        assert!(entry(&data).stale);
    }

    #[test]
    fn a_stale_project_is_parsed_again_from_its_folder_once() {
        let (data, _code, refresher) = old_project();

        assert!(refresher.ensure_fresh("demo").unwrap());

        let fresh = entry(&data);
        assert!(!fresh.stale);
        assert!(fresh.nodes > 1, "the graph was made again");
        assert!(
            !refresher.ensure_fresh("demo").unwrap(),
            "nothing left to do"
        );
        assert!(!refresher.is_running("demo"));
    }

    #[test]
    fn a_project_whose_folder_is_gone_is_left_alone() {
        let (data, code, refresher) = old_project();
        drop(code);

        assert!(refresher.ensure_fresh("demo").is_err());
        assert_eq!(entry(&data).nodes, 1);
    }

    #[test]
    fn an_unknown_project_has_nothing_to_refresh() {
        let (_data, _code, refresher) = old_project();
        assert!(!refresher.ensure_fresh("nope").unwrap());
    }
}
