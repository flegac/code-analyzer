//! Opening a workspace and watching its folder for changes.

use super::*;

/// Opens the folder of a project; a git project is first fetched into a temporary folder, returned to be kept for the session.
pub(super) fn open_workspace(
    source: ProjectSource,
    name: &str,
    git: &dyn GitFetcher,
    owner: Option<&str>,
) -> Result<(Workspace, Option<tempfile::TempDir>), LiveError> {
    let langs = source
        .langs
        .iter()
        .filter_map(|lang| Registry::find(owner, lang))
        .collect();
    let options = Options {
        walk: WalkOptions {
            owner: owner.map(str::to_owned),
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
    git.fetch(
        uri,
        source.reference.as_deref(),
        &target,
        source.private_network,
    )
    .map_err(LiveError::Fetch)?;
    Ok((Workspace::open(&target, name, options)?, Some(checkout)))
}

/// The fetcher of a set of projects made without one: a git project cannot be opened.
pub(super) struct NoGit;

impl GitFetcher for NoGit {
    fn fetch(&self, _: &str, _: Option<&str>, _: &Path, _: bool) -> Result<(), String> {
        Err("this server cannot fetch git repositories".into())
    }
}

pub(super) fn watch(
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
