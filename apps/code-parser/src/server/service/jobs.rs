//! Parse jobs: the parser runs on its own thread, one job at a time.

use std::panic::{self, AssertUnwindSafe};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::thread;

use anyhow::Result;
use clap::ValueEnum;
use serde::{Deserialize, Serialize};

use super::live::Live;
use crate::lang::Lang;
use crate::server::model::{ProjectSource, is_valid_name};
use crate::server::store::{Catalogue, ProjectFiles};
use crate::walk::WalkOptions;
use crate::{Options, analyze};

const MAX_JOBS: usize = 20;
const MAX_LOG_BYTES: usize = 20_000;
const MAX_NAME_LEN: usize = 64;
const MAX_GLOB_LEN: usize = 200;
pub(super) const MAX_SIZE_BYTES: u64 = 1024 * 1024;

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
    /// Folder to parse, absolute or relative to the repository.
    pub root: String,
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
}

struct Plan {
    root: PathBuf,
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
    catalogue: Arc<dyn Catalogue>,
    files: Arc<dyn ProjectFiles>,
    repo_root: PathBuf,
    live: Live,
}

impl Jobs {
    pub fn new(
        catalogue: Arc<dyn Catalogue>,
        files: Arc<dyn ProjectFiles>,
        repo_root: PathBuf,
        live: Live,
    ) -> Self {
        Self {
            state: Arc::default(),
            catalogue,
            files,
            repo_root,
            live,
        }
    }

    pub fn start(&self, request: &ParseRequest) -> Result<Job, StartError> {
        let plan = self.plan(request)?;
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

    fn plan(&self, request: &ParseRequest) -> Result<Plan, StartError> {
        let root = self.existing(&request.root, Path::is_dir, "folder")?;
        let name = match request.name.as_deref().map(str::trim) {
            Some(name) if !name.is_empty() => name.to_owned(),
            _ => Plan::folder_name(&root)
                .map(|folder| Plan::project_name(&folder))
                .filter(|name| !name.is_empty())
                .ok_or_else(|| StartError::Invalid("give the project a name".into()))?,
        };
        if !is_valid_name(&name) {
            return Err(StartError::Invalid(format!(
                "{name:?} is not a valid project name (letters, digits, . _ -)"
            )));
        }

        let langs = request
            .langs
            .iter()
            .map(|lang| {
                Lang::from_str(lang, true)
                    .map_err(|_| StartError::Invalid(format!("unknown language {lang:?}")))
            })
            .collect::<Result<Vec<_>, _>>()?;
        let excludes: Vec<String> = request
            .exclude
            .iter()
            .map(|glob| glob.trim().to_owned())
            .filter(|glob| !glob.is_empty())
            .collect();
        if excludes.iter().any(|glob| glob.len() > MAX_GLOB_LEN) {
            return Err(StartError::Invalid("exclude pattern too long".into()));
        }
        let scip = request
            .scip
            .iter()
            .map(|path| self.existing(path, Path::is_file, "file"))
            .collect::<Result<Vec<_>, _>>()?;

        Ok(Plan {
            root,
            name,
            options: Options {
                walk: WalkOptions {
                    langs,
                    excludes,
                    respect_ignore_files: request.gitignore.unwrap_or(true),
                    max_bytes: MAX_SIZE_BYTES,
                },
                scip,
            },
        })
    }

    fn existing(
        &self,
        value: &str,
        exists: fn(&Path) -> bool,
        kind: &str,
    ) -> Result<PathBuf, StartError> {
        let value = value.trim();
        if value.is_empty() {
            return Err(StartError::Invalid("root is required".into()));
        }
        let path = self.repo_root.join(value);
        if exists(&path) {
            Ok(path)
        } else {
            Err(StartError::Invalid(format!(
                "{} is not a {kind}",
                path.display()
            )))
        }
    }

    fn run(&self, id: &str, plan: &Plan) {
        self.log(id, &format!("analysing {}\n", plan.root.display()));
        let outcome = panic::catch_unwind(AssertUnwindSafe(|| self.analyse(plan)));
        match outcome {
            Ok(Ok(report)) => {
                self.live.close(&plan.name);
                self.log(id, &report);
                self.finish(id, Status::Done);
            }
            Ok(Err(error)) => {
                self.log(id, &format!("{error:#}\n"));
                self.finish(id, Status::Failed);
            }
            Err(_) => {
                self.log(id, "the parser panicked\n");
                self.finish(id, Status::Failed);
            }
        }
    }

    fn analyse(&self, plan: &Plan) -> Result<String> {
        let (graph, stats) = analyze(&plan.root, &plan.name, &plan.options)?;
        let target = self.files.save_graph(&plan.name, &graph)?;
        let walk = &plan.options.walk;
        self.catalogue.save_source(
            &plan.name,
            &ProjectSource {
                root: plan.root.to_string_lossy().into_owned(),
                langs: walk
                    .langs
                    .iter()
                    .map(|lang| lang.name().to_owned())
                    .collect(),
                exclude: walk.excludes.clone(),
                gitignore: walk.respect_ignore_files,
            },
        )?;
        Ok(format!("{}\n{}\n", stats.summary(&plan.name), target))
    }

    fn log(&self, id: &str, text: &str) {
        self.update(id, |job| {
            job.log.push_str(text);
            if let Some(excess) = job.log.len().checked_sub(MAX_LOG_BYTES) {
                let cut = (excess..).find(|&at| job.log.is_char_boundary(at));
                job.log.drain(..cut.unwrap_or(job.log.len()));
            }
        });
    }

    fn finish(&self, id: &str, status: Status) {
        self.update(id, |job| job.status = status);
    }

    fn update(&self, id: &str, change: impl FnOnce(&mut Job)) {
        if let Some(job) = self.lock().jobs.iter_mut().find(|job| job.id == id) {
            change(job);
        }
    }

    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::time::{Duration, Instant};

    use super::*;
    use crate::server::store::FileProjects;

    fn jobs_in(workspace: &Path) -> Jobs {
        let projects = Arc::new(FileProjects::new(workspace.join("projects")));
        let live = Live::new(projects.clone(), projects.clone());
        Jobs::new(projects.clone(), projects, workspace.to_path_buf(), live)
    }

    fn request(root: &str) -> ParseRequest {
        ParseRequest {
            root: root.into(),
            ..ParseRequest::default()
        }
    }

    fn wait(jobs: &Jobs, id: &str) -> Job {
        let deadline = Instant::now() + Duration::from_secs(30);
        loop {
            let job = jobs.get(id).unwrap();
            if job.status != Status::Running || Instant::now() > deadline {
                return job;
            }
            thread::sleep(Duration::from_millis(20));
        }
    }

    #[test]
    fn parses_a_folder_into_the_data_directory() {
        let workspace = tempfile::tempdir().unwrap();
        let sources = workspace.path().join("sources");
        fs::create_dir(&sources).unwrap();
        fs::write(sources.join("app.py"), "def run():\n    return 1\n").unwrap();
        let jobs = jobs_in(workspace.path());

        let started = jobs.start(&request("sources")).unwrap();
        let job = wait(&jobs, &started.id);

        assert_eq!(started.name, "sources");
        assert_eq!(job.status, Status::Done, "{}", job.log);
        assert!(
            workspace
                .path()
                .join("projects/sources/graph.json")
                .is_file()
        );
        assert_eq!(jobs.all().len(), 1);
    }

    #[test]
    fn folder_names_become_project_names() {
        assert_eq!(Plan::project_name("my app (v2)"), "my-app--v2-");
        assert_eq!(Plan::project_name("_private"), "private");
        assert_eq!(Plan::project_name("---"), "");
    }

    #[test]
    fn rejects_bad_requests() {
        let workspace = tempfile::tempdir().unwrap();
        fs::create_dir(workspace.path().join("sources")).unwrap();
        let jobs = jobs_in(workspace.path());

        let invalid = |request: ParseRequest| match jobs.start(&request) {
            Err(StartError::Invalid(message)) => message,
            other => panic!("expected an invalid request, got {other:?}"),
        };
        assert!(invalid(request("")).contains("required"));
        assert!(invalid(request("nowhere")).contains("is not a folder"));
        assert!(
            invalid(ParseRequest {
                name: Some("../escape".into()),
                ..request("sources")
            })
            .contains("not a valid project name")
        );
        assert!(
            invalid(ParseRequest {
                langs: vec!["cobol".into()],
                ..request("sources")
            })
            .contains("unknown language")
        );
    }

    #[test]
    fn rejects_a_missing_scip_index() {
        let workspace = tempfile::tempdir().unwrap();
        fs::create_dir(workspace.path().join("sources")).unwrap();
        let jobs = jobs_in(workspace.path());
        let request = ParseRequest {
            scip: vec!["index.scip".into()],
            ..request("sources")
        };

        assert!(matches!(jobs.start(&request), Err(StartError::Invalid(_))));
    }
}
