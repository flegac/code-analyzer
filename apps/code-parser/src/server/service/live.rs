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

mod error;
mod watching;

pub use self::error::*;
use self::watching::*;

/// The watcher reports bursts (saving a file, switching branch); changes are taken once it is quiet.
const QUIET_PERIOD: Duration = Duration::from_millis(150);
const MAX_BATCH: usize = 20_000;
const EVENT_BACKLOG: usize = 256;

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
            tracing::warn!("warning: {error:#}");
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
            .filter(|source| source.database.is_none())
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
                    Err(error) => tracing::warn!("{}: {error}", project.name),
                }
            }
        });
    }
}

#[cfg(test)]
mod tests;
