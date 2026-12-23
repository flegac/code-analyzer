//! Parse jobs: the parser runs on its own thread, one job at a time.

use std::panic::{self, AssertUnwindSafe};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::thread;

use anyhow::{Context, Result, anyhow};
use serde::{Deserialize, Serialize};

use super::library::Library;
use super::live::Live;
use crate::datamodel::{self, DatabaseUri};
use crate::graph::vault::Config;
use crate::lang::Registry;
use crate::server::model::{MAX_SIZE_BYTES, ProjectSource, Rights, is_valid_name};
use crate::server::port::{GitFetcher, Secrets};
use crate::walk::WalkOptions;
use crate::{Options, analyze};

mod execution;
mod planning;

const MAX_JOBS: usize = 20;
const MAX_LOG_BYTES: usize = 20_000;
const MAX_NAME_LEN: usize = 64;
const MAX_GLOB_LEN: usize = 200;
const MAX_URI_LEN: usize = 500;
const MAX_REFERENCE_LEN: usize = 100;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Status {
    Running,
    Done,
    Failed,
}

#[derive(Debug, Clone, Serialize)]
pub struct Job {
    pub id: String,
    pub name: String,
    pub status: Status,
    pub log: String,
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
pub struct ParseRequest {
    /// Folder to parse, absolute or relative to the repository. Not used when `git` is given.
    pub root: String,
    /// A git repository (an `https://` address) to download, parse and forget: it is cloned into a temporary
    /// folder that is deleted once the analysis is over, nothing of it is kept but the graph.
    pub git: Option<String>,
    /// The branch or tag of the repository to take, default: the one it offers.
    pub reference: Option<String>,
    /// A database to read the data model of (`postgres://`, `mysql://`, `mariadb://`, `sqlite://`), read-only. Only
    /// the address without its user and password is kept with the project; the login goes to the keyring.
    pub database: Option<String>,
    /// The user of the database, in place of the one of the address; the stored one when none is given.
    pub user: Option<String>,
    /// The password of the database, when the address does not hold it; the stored one when none is given.
    pub password: Option<String>,
    /// Project name, default: the folder name.
    pub name: Option<String>,
    /// Empty means every language.
    pub langs: Vec<String>,
    pub exclude: Vec<String>,
    /// Honour `.gitignore` and the like, default: yes.
    pub gitignore: Option<bool>,
    /// SCIP indexes refining the resolution.
    pub scip: Vec<String>,
}

#[derive(Debug, PartialEq, Eq)]
pub enum StartError {
    Invalid(String),
    Busy,
    Forbidden(String),
}

/// Where the code to analyse comes from.
enum Origin {
    Folder,
    Git {
        uri: String,
        reference: Option<String>,
        /// Whether the repository may be on a private address.
        private_network: bool,
    },
    Database(crate::datamodel::DatabaseUri),
}

struct Plan {
    /// The folder to parse; empty for a git repository, which is fetched when the job runs.
    root: PathBuf,
    origin: Origin,
    name: String,
    options: Options,
}

impl Plan {
    /// A folder name turned into a valid project name.
    fn project_name(folder: &str) -> String {
        let cleaned: String = folder
            .chars()
            .map(|c| {
                if c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-') {
                    c
                } else {
                    '-'
                }
            })
            .collect();
        cleaned
            .trim_start_matches(|c: char| !c.is_ascii_alphanumeric())
            .chars()
            .take(MAX_NAME_LEN)
            .collect()
    }

    /// The name of a repository, from its address: `https://host/team/app.git` gives `app`.
    fn repository_name(uri: &str) -> String {
        let path = uri.split(['?', '#']).next().unwrap_or_default();
        let last = path
            .trim_end_matches('/')
            .rsplit('/')
            .next()
            .unwrap_or_default();
        Self::project_name(last.strip_suffix(".git").unwrap_or(last))
    }

    fn folder_name(root: &Path) -> Option<String> {
        let absolute = root.canonicalize().ok()?;
        Some(absolute.file_name()?.to_string_lossy().into_owned())
    }
}

#[derive(Default)]
struct State {
    next_id: u64,
    jobs: Vec<Job>,
}

#[derive(Clone)]
pub struct Jobs {
    state: Arc<Mutex<State>>,
    library: Library,
    repo_root: PathBuf,
    live: Live,
    git: Arc<dyn GitFetcher>,
    /// Where the logins of the databases are kept.
    secrets: Arc<dyn Secrets>,
    /// The vault patterns of the space, used when importing a database.
    vault: Config,
    /// The space whose languages apply.
    owner: Option<String>,
    /// The name of this machine, for a server that runs in a container.
    machine: Option<String>,
}

impl Jobs {
    pub fn new(
        library: Library,
        repo_root: PathBuf,
        live: Live,
        git: Arc<dyn GitFetcher>,
        secrets: Arc<dyn Secrets>,
        vault: Config,
        owner: Option<String>,
    ) -> Self {
        Self {
            state: Arc::default(),
            library,
            repo_root,
            live,
            git,
            secrets,
            vault,
            owner,
            machine: None,
        }
    }

    /// A database at `localhost` is then looked for at `machine`; its address is kept as it was given.
    pub fn reaching_the_machine_as(mut self, machine: Option<String>) -> Self {
        self.machine = machine;
        self
    }

    /// Starts a job, within what the caller may do.
    pub fn start(&self, request: &ParseRequest, rights: &Rights) -> Result<Job, StartError> {
        Self::permitted(request, rights)?;
        let mut plan = self.plan(request)?;
        if let Origin::Git {
            private_network, ..
        } = &mut plan.origin
        {
            *private_network = rights.private_network;
        }
        self.within_limits(&plan, rights)?;
        let job = {
            let mut state = self.lock();
            if state.jobs.iter().any(|job| job.status == Status::Running) {
                return Err(StartError::Busy);
            }
            state.next_id += 1;
            let job = Job {
                id: state.next_id.to_string(),
                name: plan.name.clone(),
                status: Status::Running,
                log: String::new(),
            };
            state.jobs.push(job.clone());
            let stale = state.jobs.len().saturating_sub(MAX_JOBS);
            state.jobs.drain(..stale);
            job
        };

        let jobs = self.clone();
        let id = job.id.clone();
        thread::spawn(move || jobs.run(&id, &plan));
        Ok(job)
    }

    pub fn get(&self, id: &str) -> Option<Job> {
        self.lock().jobs.iter().find(|job| job.id == id).cloned()
    }

    /// Newest first.
    pub fn all(&self) -> Vec<Job> {
        self.lock().jobs.iter().rev().cloned().collect()
    }
}

#[cfg(test)]
mod tests;
