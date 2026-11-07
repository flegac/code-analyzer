//! Running a parse job on its own thread and keeping its log and status.

use super::*;

impl Jobs {
    pub(super) fn run(&self, id: &str, plan: &Plan) {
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
    pub(super) fn checkout(
        &self,
        id: &str,
        plan: &Plan,
    ) -> Result<(PathBuf, Option<tempfile::TempDir>)> {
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

    pub(super) fn analyse(&self, id: &str, plan: &Plan) -> Result<String> {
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

    pub(super) fn log(&self, id: &str, text: &str) {
        self.update(id, |job| {
            job.log.push_str(text);
            if let Some(excess) = job.log.len().checked_sub(MAX_LOG_BYTES) {
                let cut = (excess..).find(|&at| job.log.is_char_boundary(at));
                job.log.drain(..cut.unwrap_or(job.log.len()));
            }
        });
    }

    pub(super) fn finish(&self, id: &str, status: Status) {
        self.update(id, |job| job.status = status);
    }

    pub(super) fn update(&self, id: &str, change: impl FnOnce(&mut Job)) {
        if let Some(job) = self.lock().jobs.iter_mut().find(|job| job.id == id) {
            change(job);
        }
    }

    pub(super) fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }
}
