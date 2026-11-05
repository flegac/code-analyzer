//! Live projects: a folder kept parsed in memory, watched on disk, editable, with every change broadcast.

use std::collections::HashMap;
use std::fmt;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError, Weak};
use std::time::Duration;

use notify::{EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;
use tokio::sync::{broadcast, mpsc};

use super::library::Library;
use crate::Options;
use crate::incremental::{Change, Workspace, WorkspaceError};
use crate::lang::Lang;
use crate::server::model::{MAX_SIZE_BYTES, ProjectError, ProjectSource};
use crate::server::port::GitFetcher;
use crate::walk::WalkOptions;

/// The watcher reports bursts (saving a file, switching branch); changes are taken once it is quiet.
const QUIET_PERIOD: Duration = Duration::from_millis(150);
const MAX_BATCH: usize = 20_000;
const EVENT_BACKLOG: usize = 256;

#[derive(Debug)]
pub enum LiveError {
    Project(ProjectError),
    /// The project has no known source folder (it was never parsed, or by an older version).
    NoSource(String),
    Workspace(WorkspaceError),
    Watch(String),
    /// The repository of a git project could not be fetched.
    Fetch(String),
}

impl fmt::Display for LiveError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Project(error) => fmt::Display::fmt(error, formatter),
            Self::NoSource(name) => write!(
                formatter,
                "{name:?} has no source folder on record: parse it again"
            ),
            Self::Workspace(error) => fmt::Display::fmt(error, formatter),
            Self::Watch(message) => write!(formatter, "cannot watch the folder: {message}"),
            Self::Fetch(message) => write!(
                formatter,
                "cannot fetch the repository to read its code: {message}"
            ),
        }
    }
}

impl std::error::Error for LiveError {}

impl From<ProjectError> for LiveError {
    fn from(error: ProjectError) -> Self {
        Self::Project(error)
    }
}

impl From<WorkspaceError> for LiveError {
    fn from(error: WorkspaceError) -> Self {
        Self::Workspace(error)
    }
}

/// What every subscriber hears about.
#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum LiveEvent {
    Delta {
        project: String,
        change: Change,
    },
    /// The project was parsed again or removed: subscribers must ask for a new snapshot.
    Reset {
        project: String,
    },
}

impl LiveEvent {
    pub fn project(&self) -> &str {
        match self {
            Self::Delta { project, .. } | Self::Reset { project } => project,
        }
    }
}

/// A project opened in memory. Its workspace is only touched from blocking tasks.
pub struct LiveProject {
    name: String,
    library: Library,
    workspace: Mutex<Workspace>,
    /// The clone of a git project, kept for as long as the session and deleted with it.
    _checkout: Option<tempfile::TempDir>,
    /// Kept alive for as long as the session: dropping it stops the watching.
    _watcher: Mutex<Option<RecommendedWatcher>>,
}

impl LiveProject {
    pub fn name(&self) -> &str {
        &self.name
    }

    fn lock(&self) -> MutexGuard<'_, Workspace> {
        self.workspace
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
    }

    /// Keeps `graph.json` in line, so the catalogue and a later session start from the latest state.
    fn persist(&self, workspace: &Workspace) {
        if let Err(error) = self.library.save_graph(&self.name, workspace.graph()) {
            eprintln!("warning: {error:#}");
        }
    }

    /// Runs `read` on a blocking thread with the workspace locked.
    pub async fn read<T: Send + 'static>(
        self: &Arc<Self>,
        read: impl FnOnce(&Workspace) -> T + Send + 'static,
    ) -> T {
        let project = Arc::clone(self);
        tokio::task::spawn_blocking(move || read(&project.lock()))
            .await
            .expect("blocking task panicked")
    }
}

#[derive(Clone)]
pub struct Live {
    inner: Arc<Inner>,
}

struct Inner {
    library: Library,
    sessions: Mutex<HashMap<String, Arc<LiveProject>>>,
    git: Arc<dyn GitFetcher>,
    events: broadcast::Sender<Arc<LiveEvent>>,
}

impl Live {
    /// A live set of projects that cannot fetch git repositories.
    pub fn new(library: Library) -> Self {
        Self::with_git(library, Arc::new(NoGit))
    }

    /// A live set of projects that fetches the repository of a git project when its session opens.
    pub fn with_git(library: Library, git: Arc<dyn GitFetcher>) -> Self {
        Self {
            inner: Arc::new(Inner {
                library,
                git,
                sessions: Mutex::default(),
                events: broadcast::channel(EVENT_BACKLOG).0,
            }),
        }
    }

    pub fn subscribe(&self) -> broadcast::Receiver<Arc<LiveEvent>> {
        self.inner.events.subscribe()
    }

    /// The live session of a project, opened (parsed and watched) on first use.
    pub async fn open(&self, name: &str) -> Result<Arc<LiveProject>, LiveError> {
        if let Some(existing) = self.sessions().get(name) {
            return Ok(Arc::clone(existing));
        }
        let source = self
            .inner
            .library
            .source(name)?
            .ok_or_else(|| LiveError::NoSource(name.to_owned()))?;
        let project_name = name.to_owned();
        let git = Arc::clone(&self.inner.git);
        let (workspace, checkout) = tokio::task::spawn_blocking(move || {
            open_workspace(source, &project_name, git.as_ref())
        })
        .await
        .expect("blocking task panicked")?;

        let (paths, changes) = mpsc::unbounded_channel();
        let watcher = watch(workspace.root(), paths)?;
        let project = Arc::new(LiveProject {
            name: name.to_owned(),
            library: self.inner.library.clone(),
            workspace: Mutex::new(workspace),
            _checkout: checkout,
            _watcher: Mutex::new(Some(watcher)),
        });

        let mut sessions = self.sessions();
        if let Some(existing) = sessions.get(name) {
            return Ok(Arc::clone(existing));
        }
        sessions.insert(name.to_owned(), Arc::clone(&project));
        drop(sessions);
        self.follow_disk(Arc::downgrade(&project), changes);
        Ok(project)
    }

    /// Forgets the session of a project (it was parsed again or removed) and tells the subscribers.
    pub fn close(&self, name: &str) {
        let closed = self.sessions().remove(name);
        if closed.is_some() {
            self.publish(LiveEvent::Reset {
                project: name.to_owned(),
            });
        }
    }

    /// Applies a change made through the server, then tells the subscribers.
    pub async fn mutate(
        &self,
        project: &Arc<LiveProject>,
        work: impl FnOnce(&mut Workspace) -> Result<Change, WorkspaceError> + Send + 'static,
    ) -> Result<Change, WorkspaceError> {
        let target = Arc::clone(project);
        let change = tokio::task::spawn_blocking(move || {
            let mut workspace = target.lock();
            let change = work(&mut workspace)?;
            target.persist(&workspace);
            Ok::<_, WorkspaceError>(change)
        })
        .await
        .expect("blocking task panicked")?;
        self.publish(LiveEvent::Delta {
            project: project.name.clone(),
            change: change.clone(),
        });
        Ok(change)
    }

    fn publish(&self, event: LiveEvent) {
        // nobody listening is fine
        let _ = self.inner.events.send(Arc::new(event));
    }

    fn sessions(&self) -> MutexGuard<'_, HashMap<String, Arc<LiveProject>>> {
        self.inner
            .sessions
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
    }

    /// Takes the paths the watcher reports, in quiet batches, until the session is dropped.
    fn follow_disk(&self, project: Weak<LiveProject>, mut paths: mpsc::UnboundedReceiver<PathBuf>) {
        let live = self.clone();
        tokio::spawn(async move {
            while let Some(first) = paths.recv().await {
                let mut batch = vec![first];
                while batch.len() < MAX_BATCH {
                    match tokio::time::timeout(QUIET_PERIOD, paths.recv()).await {
                        Ok(Some(path)) => batch.push(path),
                        Ok(None) | Err(_) => break,
                    }
                }
                batch.sort();
                batch.dedup();

                let Some(project) = project.upgrade() else {
                    break;
                };
                let target = Arc::clone(&project);
                let outcome = tokio::task::spawn_blocking(move || {
                    let mut workspace = target.lock();
                    let change = workspace.refresh(&batch);
                    if matches!(change, Ok(Some(_))) {
                        target.persist(&workspace);
                    }
                    change
                })
                .await
                .expect("blocking task panicked");

                match outcome {
                    Ok(Some(change)) => live.publish(LiveEvent::Delta {
                        project: project.name.clone(),
                        change,
                    }),
                    Ok(None) => {}
                    Err(error) => eprintln!("warning: {}: {error}", project.name),
                }
            }
        });
    }
}

/// Opens the folder of a project; a git project is first fetched into a temporary folder, returned to be kept for the session.
fn open_workspace(
    source: ProjectSource,
    name: &str,
    git: &dyn GitFetcher,
) -> Result<(Workspace, Option<tempfile::TempDir>), LiveError> {
    let langs = source
        .langs
        .iter()
        .filter_map(|lang| lang.parse::<Lang>().ok())
        .collect();
    let options = Options {
        walk: WalkOptions {
            langs,
            excludes: source.exclude,
            respect_ignore_files: source.gitignore,
            max_bytes: MAX_SIZE_BYTES,
        },
        scip: Vec::new(),
    };
    let Some(uri) = source.git.as_deref() else {
        return Ok((
            Workspace::open(Path::new(&source.root), name, options)?,
            None,
        ));
    };
    let checkout = tempfile::Builder::new()
        .prefix("code-analyzer-")
        .tempdir()
        .map_err(|error| LiveError::Fetch(error.to_string()))?;
    let target = checkout.path().join("repository");
    git.fetch(uri, source.reference.as_deref(), &target)
        .map_err(LiveError::Fetch)?;
    Ok((Workspace::open(&target, name, options)?, Some(checkout)))
}

/// The fetcher of a set of projects made without one: a git project cannot be opened.
struct NoGit;

impl GitFetcher for NoGit {
    fn fetch(&self, _: &str, _: Option<&str>, _: &Path) -> Result<(), String> {
        Err("this server cannot fetch git repositories".into())
    }
}

fn watch(
    root: &Path,
    paths: mpsc::UnboundedSender<PathBuf>,
) -> Result<RecommendedWatcher, LiveError> {
    let mut watcher = notify::recommended_watcher(move |result: notify::Result<notify::Event>| {
        let Ok(event) = result else {
            return;
        };
        if matches!(event.kind, EventKind::Access(_)) {
            return;
        }
        for path in event.paths {
            let _ = paths.send(path);
        }
    })
    .map_err(|error| LiveError::Watch(error.to_string()))?;
    watcher
        .watch(root, RecursiveMode::Recursive)
        .map_err(|error| LiveError::Watch(error.to_string()))?;
    Ok(watcher)
}

#[cfg(test)]
mod tests {
    use std::fs;

    use super::*;
    use crate::incremental::TextEdit;
    use crate::server::adapter::FileProjects;

    struct Fixture {
        _directory: tempfile::TempDir,
        sources: PathBuf,
        live: Live,
    }

    fn fixture() -> Fixture {
        let directory = tempfile::tempdir().unwrap();
        let sources = directory.path().join("sources");
        let data = directory.path().join("projects");
        fs::create_dir_all(&sources).unwrap();
        fs::create_dir_all(data.join("demo")).unwrap();
        fs::write(sources.join("app.py"), "def run():\n    return 1\n").unwrap();
        let projects = Arc::new(FileProjects::new(data));
        let library = Library::new(projects.clone(), projects);
        library
            .save_source(
                "demo",
                &ProjectSource {
                    root: sources.to_string_lossy().into_owned(),
                    langs: vec!["python".into()],
                    exclude: Vec::new(),
                    gitignore: true,
                    git: None,
                    reference: None,
                },
            )
            .unwrap();
        Fixture {
            sources,
            live: Live::new(library),
            _directory: directory,
        }
    }

    /// "Downloads" the folder prepared by the test.
    struct Copying(PathBuf);

    impl GitFetcher for Copying {
        fn fetch(&self, _: &str, reference: Option<&str>, target: &Path) -> Result<(), String> {
            assert_eq!(reference, Some("main"));
            fs::create_dir_all(target).map_err(|error| error.to_string())?;
            for entry in fs::read_dir(&self.0).map_err(|error| error.to_string())? {
                let path = entry.map_err(|error| error.to_string())?.path();
                fs::copy(&path, target.join(path.file_name().unwrap()))
                    .map_err(|error| error.to_string())?;
            }
            Ok(())
        }
    }

    #[tokio::test]
    async fn opens_a_git_project_from_a_fresh_clone_that_lives_with_the_session() {
        let fixture = fixture();
        let library = fixture.live.inner.library.clone();
        library
            .save_source(
                "demo",
                &ProjectSource {
                    root: "https://example.org/team/demo.git".into(),
                    langs: vec!["python".into()],
                    exclude: Vec::new(),
                    gitignore: true,
                    git: Some("https://example.org/team/demo.git".into()),
                    reference: Some("main".into()),
                },
            )
            .unwrap();
        let live = Live::with_git(library, Arc::new(Copying(fixture.sources.clone())));

        let project = live.open("demo").await.unwrap();
        let text = project
            .read(|workspace| workspace.source("app.py").map(str::to_owned))
            .await;
        assert!(text.is_some_and(|text| text.contains("def run")));

        let clone = project._checkout.as_ref().unwrap().path().to_path_buf();
        assert!(clone.exists());
        drop(project);
        live.close("demo");
        assert!(!clone.exists());

        assert!(matches!(
            fixture.live.open("demo").await,
            Err(LiveError::Fetch(_))
        ));
    }

    #[tokio::test]
    async fn opens_a_project_from_its_source_record() {
        let fixture = fixture();

        let project = fixture.live.open("demo").await.unwrap();
        let (nodes, again) = (
            project
                .read(|workspace| workspace.graph().nodes.len())
                .await,
            fixture.live.open("demo").await.unwrap(),
        );

        assert!(nodes >= 2);
        assert!(Arc::ptr_eq(&project, &again));
        assert!(matches!(
            fixture.live.open("missing").await,
            Err(LiveError::NoSource(_))
        ));
        assert!(matches!(
            fixture.live.open("../x").await,
            Err(LiveError::Project(_))
        ));
    }

    #[tokio::test]
    async fn an_edit_is_broadcast_and_written_to_disk() {
        let fixture = fixture();
        let project = fixture.live.open("demo").await.unwrap();
        let mut events = fixture.live.subscribe();

        let change = fixture
            .live
            .mutate(&project, |workspace| {
                workspace.edit(
                    "app.py",
                    &[TextEdit {
                        start: 0,
                        end: 0,
                        text: "# edited\n".into(),
                    }],
                )
            })
            .await
            .unwrap();

        let event = events.recv().await.unwrap();
        assert!(
            matches!(&*event, LiveEvent::Delta { project, change: heard }
            if project == "demo" && heard.revision == change.revision)
        );
        let text = fs::read_to_string(fixture.sources.join("app.py")).unwrap();
        assert!(text.starts_with("# edited\n"));
    }

    #[tokio::test]
    async fn a_change_on_disk_is_noticed_by_the_watcher() {
        let fixture = fixture();
        let project = fixture.live.open("demo").await.unwrap();
        let mut events = fixture.live.subscribe();

        fs::write(fixture.sources.join("extra.py"), "LIMIT = 3\n").unwrap();

        let heard = tokio::time::timeout(Duration::from_secs(20), events.recv())
            .await
            .expect("the watcher reported nothing")
            .unwrap();
        let LiveEvent::Delta { change, .. } = &*heard else {
            panic!("expected a delta");
        };
        assert!(
            change
                .delta
                .nodes
                .iter()
                .any(|node| node.id == "extra::LIMIT")
        );
        assert_eq!(project.read(|workspace| workspace.files().len()).await, 2);
    }

    #[tokio::test]
    async fn closing_a_session_tells_the_subscribers() {
        let fixture = fixture();
        fixture.live.open("demo").await.unwrap();
        let mut events = fixture.live.subscribe();

        fixture.live.close("demo");

        let event = events.recv().await.unwrap();
        assert!(matches!(&*event, LiveEvent::Reset { project } if project == "demo"));
    }
}
