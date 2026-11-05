//! Live projects: a folder kept parsed in memory, watched on disk, editable, with every change broadcast.

use std::collections::HashMap;
use std::fmt;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError, Weak};
use std::time::Duration;

use clap::ValueEnum;
use notify::{EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;
use tokio::sync::{broadcast, mpsc};

use super::jobs::MAX_SIZE_BYTES;
use crate::Options;
use crate::incremental::{Change, Workspace, WorkspaceError};
use crate::lang::Lang;
use crate::server::model::{ProjectError, ProjectSource};
use crate::server::store::{Catalogue, ProjectFiles};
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
    files: Arc<dyn ProjectFiles>,
    workspace: Mutex<Workspace>,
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
        if let Err(error) = self.files.save_graph(&self.name, workspace.graph()) {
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
    catalogue: Arc<dyn Catalogue>,
    files: Arc<dyn ProjectFiles>,
    sessions: Mutex<HashMap<String, Arc<LiveProject>>>,
    events: broadcast::Sender<Arc<LiveEvent>>,
}

impl Live {
    pub fn new(catalogue: Arc<dyn Catalogue>, files: Arc<dyn ProjectFiles>) -> Self {
        Self {
            inner: Arc::new(Inner {
                catalogue,
                files,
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
            .catalogue
            .source(name)?
            .ok_or_else(|| LiveError::NoSource(name.to_owned()))?;
        let project_name = name.to_owned();
        let workspace = tokio::task::spawn_blocking(move || open_workspace(source, &project_name))
            .await
            .expect("blocking task panicked")?;

        let (paths, changes) = mpsc::unbounded_channel();
        let watcher = watch(workspace.root(), paths)?;
        let project = Arc::new(LiveProject {
            name: name.to_owned(),
            files: Arc::clone(&self.inner.files),
            workspace: Mutex::new(workspace),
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

fn open_workspace(source: ProjectSource, name: &str) -> Result<Workspace, LiveError> {
    let langs = source
        .langs
        .iter()
        .filter_map(|lang| Lang::from_str(lang, true).ok())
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
    Ok(Workspace::open(Path::new(&source.root), name, options)?)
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
    use crate::server::store::FileProjects;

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
        projects
            .save_source(
                "demo",
                &ProjectSource {
                    root: sources.to_string_lossy().into_owned(),
                    langs: vec!["python".into()],
                    exclude: Vec::new(),
                    gitignore: true,
                },
            )
            .unwrap();
        Fixture {
            sources,
            live: Live::new(projects.clone(), projects),
            _directory: directory,
        }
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
