//! Keeps the projects of the catalogue in the format the viewer expects: a graph made by an older parser is parsed
//! again, from the folder it came from, the first time it is asked for.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use anyhow::{Context, Result, bail};
use clap::ValueEnum;

use crate::lang::Lang;
use crate::server::catalog::{self, ProjectSource};
use crate::server::jobs::MAX_SIZE_BYTES;
use crate::server::live::Live;
use crate::walk::WalkOptions;
use crate::{Options, analyze, write_project};

#[derive(Clone)]
pub struct Refresher {
    data_dir: PathBuf,
    live: Live,
    /// One lock per project: whoever comes second waits for the parse of the first, then finds it fresh.
    locks: Arc<Mutex<HashMap<String, Arc<Mutex<()>>>>>,
    running: Arc<Mutex<HashSet<String>>>,
}

impl Refresher {
    pub fn new(data_dir: PathBuf, live: Live) -> Self {
        Self {
            data_dir,
            live,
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

        let directory = catalog::project_directory(&self.data_dir, name)?;
        let Some(entry) = catalog::describe(&directory) else {
            return Ok(false);
        };
        if !entry.stale {
            return Ok(false);
        }

        lock(&self.running).insert(name.to_owned());
        let outcome = self.reparse(name, &directory);
        lock(&self.running).remove(name);
        outcome.map(|()| true)
    }

    /// Parses again, on a thread of their own, every project that needs it.
    pub fn refresh_stale_in_background(&self) {
        for entry in catalog::list_projects(&self.data_dir)
            .into_iter()
            .filter(|entry| entry.stale)
        {
            if self.is_running(&entry.id) {
                continue;
            }
            let refresher = self.clone();
            std::thread::spawn(move || {
                if let Err(error) = refresher.ensure_fresh(&entry.id) {
                    eprintln!("could not parse {} again: {error:#}", entry.id);
                }
            });
        }
    }

    fn reparse(&self, name: &str, directory: &Path) -> Result<()> {
        let Some(source) = catalog::read_source(directory) else {
            bail!("the folder of the project is not recorded");
        };
        let root = PathBuf::from(&source.root);
        if !root.is_dir() {
            bail!("{} is no longer there", root.display());
        }
        let langs = source
            .langs
            .iter()
            .map(|lang| Lang::from_str(lang, true).map_err(|error| anyhow::anyhow!(error)))
            .collect::<Result<Vec<_>>>()?;
        let options = Options {
            walk: WalkOptions {
                langs,
                excludes: source.exclude.clone(),
                respect_ignore_files: source.gitignore,
                max_bytes: MAX_SIZE_BYTES,
            },
            scip: Vec::new(),
        };

        let (graph, _) = analyze(&root, name, &options)?;
        write_project(&self.data_dir, name, &graph).context("writing the graph")?;
        catalog::write_source(directory, &ProjectSource { ..source })?;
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

    /// A project in the catalogue whose graph has no format, made from one Python file.
    fn old_project() -> (tempfile::TempDir, tempfile::TempDir, Refresher) {
        let data = tempfile::tempdir().unwrap();
        let code = tempfile::tempdir().unwrap();
        fs::write(code.path().join("app.py"), "def run():\n    return 1\n").unwrap();

        let directory = data.path().join("demo");
        fs::create_dir_all(&directory).unwrap();
        let graph = serde_json::json!({
            "schema": catalog::GRAPH_SCHEMA,
            "meta": { "name": "demo", "languages": ["python"], "root": code.path().to_string_lossy() },
            "nodes": [{ "id": "old" }],
            "edges": [],
        });
        fs::write(directory.join("graph.json"), graph.to_string()).unwrap();

        let refresher = Refresher::new(
            data.path().to_path_buf(),
            Live::new(data.path().to_path_buf()),
        );
        (data, code, refresher)
    }

    fn entry(data: &tempfile::TempDir) -> catalog::CatalogEntry {
        catalog::describe(&data.path().join("demo")).unwrap()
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
