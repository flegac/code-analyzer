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
            Origin::Folder | Origin::Database(_) => Ok((plan.root.clone(), None)),
            Origin::Git {
                uri,
                reference,
                private_network,
            } => {
                self.log(id, &format!("fetching {uri}\n"));
                let temporary = tempfile::Builder::new()
                    .prefix("code-analyzer-")
                    .tempdir()
                    .context("creating a temporary folder")?;
                let target = temporary.path().join("repository");
                self.git
                    .fetch(uri, reference.as_deref(), &target, *private_network)
                    .map_err(|message| anyhow!(message))?;
                Ok((target, Some(temporary)))
            }
        }
    }

    pub(super) fn analyse(&self, id: &str, plan: &Plan) -> Result<String> {
        if let Origin::Database(uri) = &plan.origin {
            return self.explore(id, &plan.name, uri);
        }
        // `_checkout` keeps the clone until the analysis is over
        let (root, _checkout) = self.checkout(id, plan)?;
        self.log(id, &format!("analysing {}\n", root.display()));
        let (graph, stats) = analyze(&root, &plan.name, &plan.options)?;
        let target = self.library.save_graph(&plan.name, &graph)?;
        let walk = &plan.options.walk;
        let (recorded_root, git, reference) = match &plan.origin {
            Origin::Folder => (plan.root.to_string_lossy().into_owned(), None, None),
            Origin::Git { uri, reference, .. } => {
                (uri.clone(), Some(uri.clone()), reference.clone())
            }
            Origin::Database(_) => unreachable!("a database is explored, not parsed"),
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
                database: None,
                private_network: matches!(
                    plan.origin,
                    Origin::Git {
                        private_network: true,
                        ..
                    }
                ),
            },
        )?;
        Ok(format!("{}\n{}\n", stats.summary(&plan.name), target))
    }

    /// Reads the data model of a database into the graph of the project. The address is kept without its user and
    /// password; once the database has answered, the login goes to the keyring to read the model again later.
    fn explore(&self, id: &str, name: &str, uri: &DatabaseUri) -> Result<String> {
        let address = uri.public();
        self.log(id, &format!("reading the data model of {address}\n"));
        let mut model = match &self.machine {
            Some(machine) => datamodel::introspect(&uri.clone().through(machine))?,
            None => datamodel::introspect(uri)?,
        };
        let keys = |model: &datamodel::DataModel| -> usize {
            model
                .tables
                .iter()
                .map(|table| table.foreign_keys.len())
                .sum()
        };
        let declared = keys(&model);
        datamodel::infer_references(&mut model);
        let inferred = keys(&model) - declared;
        self.remember_login(id, uri);
        let graph = datamodel::to_graph_with(&model, name, &address, &self.vault);
        let target = self.library.save_graph(name, &graph)?;
        self.library.save_source(
            name,
            &ProjectSource {
                database: Some(address.clone()),
                ..ProjectSource::of_folder(address)
            },
        )?;
        let columns: usize = model.tables.iter().map(|table| table.columns.len()).sum();
        Ok(format!(
            "{name}: {} tables and views, {columns} columns, {declared} foreign keys declared, {inferred} read from the names of the columns\n{target}\n",
            model.tables.len()
        ))
    }

    /// Keeps the login the database accepted, unless it is the one already kept.
    fn remember_login(&self, id: &str, uri: &DatabaseUri) {
        let (key, login) = (uri.public(), uri.credentials());
        if login.is_empty() || self.secrets.get(&key).as_ref() == Some(&login) {
            return;
        }
        if let Err(reason) = self.secrets.set(&key, &login) {
            self.log(
                id,
                &format!("the login could not be kept, it will be asked again: {reason}\n"),
            );
        }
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
