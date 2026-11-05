//! Parse jobs: the parser runs on its own thread, one job at a time.

use std::panic::{self, AssertUnwindSafe};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::thread;

use anyhow::{Context, Result, anyhow};
use serde::{Deserialize, Serialize};

use super::library::Library;
use super::live::Live;
use crate::lang::Lang;
use crate::server::model::{MAX_SIZE_BYTES, ProjectSource, is_valid_name};
use crate::server::port::GitFetcher;
use crate::walk::WalkOptions;
use crate::{Options, analyze};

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

/// Where the code to analyse comes from.
enum Origin {
    Folder,
    Git {
        uri: String,
        reference: Option<String>,
    },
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
}

impl Jobs {
    pub fn new(library: Library, repo_root: PathBuf, live: Live, git: Arc<dyn GitFetcher>) -> Self {
        Self {
            state: Arc::default(),
            library,
            repo_root,
            live,
            git,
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

    /// The address and reference of a repository to fetch, checked: only `https://` addresses are taken.
    fn repository(request: &ParseRequest) -> Result<Option<Origin>, StartError> {
        let Some(uri) = request
            .git
            .as_deref()
            .map(str::trim)
            .filter(|uri| !uri.is_empty())
        else {
            return Ok(None);
        };
        let rest = uri.strip_prefix("https://").unwrap_or_default();
        let host = rest.split(['/', '?', '#']).next().unwrap_or_default();
        if host.is_empty()
            || !rest.contains('/')
            || uri.len() > MAX_URI_LEN
            || uri.chars().any(|c| c.is_whitespace() || c.is_control())
        {
            return Err(StartError::Invalid(
                "a git repository is an address like https://github.com/team/app".into(),
            ));
        }
        let reference = request
            .reference
            .as_deref()
            .map(str::trim)
            .filter(|name| !name.is_empty());
        if let Some(name) = reference
            && (name.len() > MAX_REFERENCE_LEN
                || name.starts_with('-')
                || !name
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-' | '/')))
        {
            return Err(StartError::Invalid(format!(
                "{name:?} is not a branch or a tag"
            )));
        }
        Ok(Some(Origin::Git {
            uri: uri.to_owned(),
            reference: reference.map(str::to_owned),
        }))
    }

    fn plan(&self, request: &ParseRequest) -> Result<Plan, StartError> {
        let origin = Self::repository(request)?;
        let (root, default_name) = match &origin {
            Some(Origin::Git { uri, .. }) => (PathBuf::new(), Some(Plan::repository_name(uri))),
            _ => {
                let root = self.existing(&request.root, Path::is_dir, "folder")?;
                let folder = Plan::folder_name(&root).map(|folder| Plan::project_name(&folder));
                (root, folder)
            }
        };
        let name = match request.name.as_deref().map(str::trim) {
            Some(name) if !name.is_empty() => name.to_owned(),
            _ => default_name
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
                lang.parse::<Lang>()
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
            origin: origin.unwrap_or(Origin::Folder),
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
        let outcome = panic::catch_unwind(AssertUnwindSafe(|| self.analyse(id, plan)));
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

    /// The folder to parse: the one given, or a fresh clone of the repository in a temporary folder, which is
    /// deleted when the returned guard is dropped.
    fn checkout(&self, id: &str, plan: &Plan) -> Result<(PathBuf, Option<tempfile::TempDir>)> {
        match &plan.origin {
            Origin::Folder => Ok((plan.root.clone(), None)),
            Origin::Git { uri, reference } => {
                self.log(id, &format!("fetching {uri}\n"));
                let temporary = tempfile::Builder::new()
                    .prefix("code-analyzer-")
                    .tempdir()
                    .context("creating a temporary folder")?;
                let target = temporary.path().join("repository");
                self.git
                    .fetch(uri, reference.as_deref(), &target)
                    .map_err(|message| anyhow!(message))?;
                Ok((target, Some(temporary)))
            }
        }
    }

    fn analyse(&self, id: &str, plan: &Plan) -> Result<String> {
        // `_checkout` keeps the clone until the analysis is over
        let (root, _checkout) = self.checkout(id, plan)?;
        self.log(id, &format!("analysing {}\n", root.display()));
        let (graph, stats) = analyze(&root, &plan.name, &plan.options)?;
        let target = self.library.save_graph(&plan.name, &graph)?;
        let walk = &plan.options.walk;
        let (recorded_root, git, reference) = match &plan.origin {
            Origin::Folder => (plan.root.to_string_lossy().into_owned(), None, None),
            Origin::Git { uri, reference } => (uri.clone(), Some(uri.clone()), reference.clone()),
        };
        self.library.save_source(
            &plan.name,
            &ProjectSource {
                root: recorded_root,
                langs: walk
                    .langs
                    .iter()
                    .map(|lang| lang.name().to_owned())
                    .collect(),
                exclude: walk.excludes.clone(),
                gitignore: walk.respect_ignore_files,
                git,
                reference,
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
    use crate::server::adapter::FileProjects;

    /// Stands for the network: "downloads" a folder prepared by the test, and remembers where it put it.
    struct Prepared {
        folder: PathBuf,
        fetched: Mutex<Option<(String, Option<String>, PathBuf)>>,
    }

    impl GitFetcher for Prepared {
        fn fetch(&self, uri: &str, reference: Option<&str>, target: &Path) -> Result<(), String> {
            fs::create_dir_all(target).map_err(|error| error.to_string())?;
            for entry in fs::read_dir(&self.folder).map_err(|error| error.to_string())? {
                let path = entry.map_err(|error| error.to_string())?.path();
                fs::copy(&path, target.join(path.file_name().unwrap()))
                    .map_err(|error| error.to_string())?;
            }
            *self.fetched.lock().unwrap() = Some((
                uri.to_owned(),
                reference.map(str::to_owned),
                target.to_path_buf(),
            ));
            Ok(())
        }
    }

    struct Unreachable;

    impl GitFetcher for Unreachable {
        fn fetch(&self, _: &str, _: Option<&str>, _: &Path) -> Result<(), String> {
            Err("git clone failed: could not resolve host".into())
        }
    }

    fn jobs_with(workspace: &Path, git: Arc<dyn GitFetcher>) -> Jobs {
        let projects = Arc::new(FileProjects::new(workspace.join("projects")));
        let library = Library::new(projects.clone(), projects);
        let live = Live::new(library.clone());
        Jobs::new(library, workspace.to_path_buf(), live, git)
    }

    fn jobs_in(workspace: &Path) -> Jobs {
        jobs_with(workspace, Arc::new(Unreachable))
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
    fn parses_a_git_repository_in_a_temporary_folder_that_is_deleted_afterwards() {
        let workspace = tempfile::tempdir().unwrap();
        let prepared = workspace.path().join("prepared");
        fs::create_dir(&prepared).unwrap();
        fs::write(prepared.join("app.py"), "def run():\n    return 1\n").unwrap();
        let git = Arc::new(Prepared {
            folder: prepared,
            fetched: Mutex::new(None),
        });
        let jobs = jobs_with(workspace.path(), git.clone());

        let started = jobs
            .start(&ParseRequest {
                git: Some("https://example.org/team/demo-app.git".into()),
                reference: Some("release/1.0".into()),
                ..ParseRequest::default()
            })
            .unwrap();
        let job = wait(&jobs, &started.id);

        assert_eq!(started.name, "demo-app");
        assert_eq!(job.status, Status::Done, "{}", job.log);
        assert!(
            workspace
                .path()
                .join("projects/demo-app/graph.json")
                .is_file()
        );
        let (uri, reference, target) = git.fetched.lock().unwrap().clone().unwrap();
        assert_eq!(uri, "https://example.org/team/demo-app.git");
        assert_eq!(reference.as_deref(), Some("release/1.0"));
        assert!(!target.exists(), "the clone is kept");
        let source = jobs.library.source("demo-app").unwrap().unwrap();
        assert_eq!(
            source.git.as_deref(),
            Some("https://example.org/team/demo-app.git")
        );
    }

    #[test]
    fn a_repository_that_cannot_be_fetched_fails_the_job_with_the_reason() {
        let workspace = tempfile::tempdir().unwrap();
        let jobs = jobs_in(workspace.path());

        let started = jobs
            .start(&ParseRequest {
                git: Some("https://example.org/team/app".into()),
                ..ParseRequest::default()
            })
            .unwrap();
        let job = wait(&jobs, &started.id);

        assert_eq!(job.status, Status::Failed);
        assert!(job.log.contains("could not resolve host"), "{}", job.log);
        assert!(!workspace.path().join("projects/app").exists());
    }

    #[test]
    fn only_https_repositories_are_taken() {
        let workspace = tempfile::tempdir().unwrap();
        let jobs = jobs_in(workspace.path());
        let invalid = |git: &str, reference: Option<&str>| {
            matches!(
                jobs.start(&ParseRequest {
                    git: Some(git.into()),
                    reference: reference.map(str::to_owned),
                    ..ParseRequest::default()
                }),
                Err(StartError::Invalid(_))
            )
        };

        assert!(invalid("file:///etc", None));
        assert!(invalid("ssh://host/team/app", None));
        assert!(invalid("git@github.com:team/app.git", None));
        assert!(invalid("https://", None));
        assert!(invalid("https://github.com", None));
        assert!(invalid("https://github.com/team/app with space", None));
        assert!(invalid(
            "https://github.com/team/app",
            Some("--upload-pack=evil")
        ));
        assert!(invalid("https://github.com/team/app", Some("a b")));
    }

    #[test]
    fn repositories_give_their_name_to_the_project() {
        assert_eq!(
            Plan::repository_name("https://github.com/team/app.git"),
            "app"
        );
        assert_eq!(Plan::repository_name("https://github.com/team/app/"), "app");
        assert_eq!(
            Plan::repository_name("https://gitlab.com/g/sub/my_app?x=1#y"),
            "my_app"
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
