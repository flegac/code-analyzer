//! Checking a request and working out what to parse, and from where.

use super::*;

impl Jobs {
    /// Refuses what reaches further than the caller may: the files of the server, its databases.
    pub(super) fn permitted(request: &ParseRequest, rights: &Rights) -> Result<(), StartError> {
        let given = |value: &Option<String>| value.as_deref().is_some_and(|v| !v.trim().is_empty());
        let refuse = |what: &str| {
            Err(StartError::Forbidden(format!(
                "{what} is reserved to administrators"
            )))
        };
        if !rights.databases && given(&request.database) {
            return refuse("reading a database");
        }
        if !rights.server_files {
            if !request.scip.is_empty() {
                return refuse("using a SCIP index of the server");
            }
            if !given(&request.git) && !given(&request.database) {
                return refuse("parsing a folder of the server");
            }
        }
        Ok(())
    }

    /// A space has a size, and some may not overwrite a project.
    pub(super) fn within_limits(&self, plan: &Plan, rights: &Rights) -> Result<(), StartError> {
        let exists = self.library.entry(&plan.name).is_ok();
        if exists && !rights.delete {
            return Err(StartError::Forbidden(format!(
                "a project named {:?} already exists: give yours another name",
                plan.name
            )));
        }
        if let Some(most) = rights.max_projects
            && !exists
            && self.library.list().len() >= most
        {
            return Err(StartError::Forbidden(format!(
                "this space is limited to {most} projects"
            )));
        }
        Ok(())
    }

    /// The address and reference of a repository to fetch, checked: only `https://` addresses are taken.
    pub(super) fn repository(request: &ParseRequest) -> Result<Option<Origin>, StartError> {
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
            private_network: false,
        }))
    }

    /// The database to read the data model of, checked; a relative SQLite file is in the repository.
    pub(super) fn database(&self, request: &ParseRequest) -> Result<Option<Origin>, StartError> {
        let Some(address) = request
            .database
            .as_deref()
            .map(str::trim)
            .filter(|address| !address.is_empty())
        else {
            return Ok(None);
        };
        let uri = DatabaseUri::parse(
            address,
            request.user.as_deref(),
            request.password.as_deref(),
        )
        .map_err(StartError::Invalid)?
        .rooted(&self.repo_root);
        let uri = self.with_stored_login(uri);
        if let Some(file) = uri.file().filter(|file| !file.is_file()) {
            return Err(StartError::Invalid(format!(
                "{} is not a file",
                file.display()
            )));
        }
        Ok(Some(Origin::Database(uri)))
    }

    /// The address with the login stored for it, for what the request does not give: a user alone takes the password
    /// stored for that user.
    pub(super) fn with_stored_login(&self, uri: DatabaseUri) -> DatabaseUri {
        let given = uri.credentials();
        if given.password.is_some() {
            return uri;
        }
        match self.secrets.get(&uri.public()) {
            Some(stored) if given.user.is_none() || given.user == stored.user => {
                uri.with_credentials(&stored)
            }
            _ => uri,
        }
    }

    pub(super) fn plan(&self, request: &ParseRequest) -> Result<Plan, StartError> {
        let origin = match self.database(request)? {
            Some(database) => Some(database),
            None => Self::repository(request)?,
        };
        let (root, default_name) = match &origin {
            Some(Origin::Git { uri, .. }) => (PathBuf::new(), Some(Plan::repository_name(uri))),
            Some(Origin::Database(uri)) => (
                PathBuf::new(),
                Some(Plan::project_name(&uri.project_name())),
            ),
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
                Registry::find(self.owner.as_deref(), lang)
                    .ok_or_else(|| StartError::Invalid(format!("unknown language {lang:?}")))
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
                    owner: self.owner.clone(),
                    langs,
                    excludes,
                    respect_ignore_files: request.gitignore.unwrap_or(true),
                    max_bytes: MAX_SIZE_BYTES,
                },
                scip,
            },
        })
    }

    pub(super) fn existing(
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
}
