//! REST backend of the viewer: parses code bases on demand and manages the catalogue of graphs.
//!
//! Hexagonal: the services are the core, and they meet the outside world only through ports.
//! - `model`: the entries of the catalogue and the errors, no behaviour of the outside world;
//! - `port`: what the core needs, as traits (`Catalogue`, `ProjectFiles`, `DocumentStore`, `PluginStore`);
//! - `service`: the use cases (projects, live sessions, jobs, refresh, explorer, language plugins); they know ports, never adapters;
//! - `adapter`: one technology per implementation of a port (project folders, SQLite, yaml files);
//! - `api`: the HTTP routes, which drive the services.
//!
//! This module is the composition root, the one place that picks the adapters. Changing the technology of a port
//! means writing an adapter for it and choosing it here.

mod adapter;
mod api;
pub mod logging;
pub mod model;
mod port;
pub mod service;

use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

pub use self::adapter::OidcSettings;
use self::adapter::{
    FILTER_SEEDS, FileAccounts, FilePlugins, FileProjects, GitCli, KeyringSecrets, LAYOUT_SEEDS,
    OidcProvider, PROFILE_SEEDS, ScopedSecrets, SqliteCatalogue, YamlStore,
};
use self::api::{HostPolicy, Router, Services};
use self::model::{GUEST_SPACE, LOCAL_SPACE};
use self::port::{Catalogue, DocumentStore, IdentityProvider, PluginStore, ProjectFiles};
use self::service::{
    Access, Explorer, Gate, Jobs, Library, Live, Plugins, ProjectService, Refresher, Space, Spaces,
    Way, keep_account, set_account, token,
};
use crate::graph::vault::{Config, load as load_vault};

/// Where the metadata of the projects (the catalogue) is kept.
#[derive(Debug, Clone)]
pub enum CatalogueBackend {
    /// Read from the project folders themselves: nothing more to keep, but every graph is read to list them.
    Files,
    /// A SQLite database file.
    Sqlite(PathBuf),
}

#[derive(Debug, Clone)]
pub struct Settings {
    /// Folder holding one sub-folder per project.
    pub data_dir: PathBuf,
    /// Where the catalogue of the projects is kept.
    pub catalogue: CatalogueBackend,
    /// Folder holding one yaml file per placement (how the nodes and the clusters are laid out).
    pub layouts_dir: PathBuf,
    /// Folder holding one yaml file per filter (which nodes, links and labels are shown).
    pub filters_dir: PathBuf,
    /// Folder holding one yaml file per style (a saved look of the nodes, links and labels).
    pub profiles_dir: PathBuf,
    /// Folder holding the language plugins added at run time, one sub-folder each.
    pub plugins_dir: PathBuf,
    /// Base of the relative folders given to `/api/parse`.
    pub repo_root: PathBuf,
    /// The folder holding the code bases, where the file explorer opens; next to `repo_root` when none.
    pub workspace: Option<PathBuf>,
    /// The YAML file of the prefixes and layer words used to read a Data Vault.
    pub vault_config: PathBuf,
    /// Host names the server is deployed under, which requests and pages may use besides the local ones.
    pub allowed_hosts: Vec<String>,
    /// Folder holding the space of each user, and the one of the guests, when authentication is on.
    pub spaces_dir: PathBuf,
    pub auth: AuthSettings,
    /// What `localhost` is called in a database address, when the server runs in a container.
    pub machine_host: Option<String>,
}

/// Whether people must sign in.
#[derive(Debug, Clone)]
pub enum AuthSettings {
    /// No: whoever reaches the server is its single local user, over the folders above.
    Disabled,
    /// With accounts the server holds; each user then works in a space of their own.
    Accounts(Box<AccountAuth>),
    /// With an OpenID Connect provider; each user then works in a space of their own.
    Oidc(Box<OidcAuth>),
}

#[derive(Debug, Clone)]
pub struct AccountAuth {
    /// The file the accounts are kept in.
    pub accounts: PathBuf,
    /// Accounts given before the start; without an administrator here or in the file, the viewer creates one.
    pub preset: Vec<PresetAccount>,
    /// The address people reach the application at, when known.
    pub public_url: Option<String>,
    /// Whether only this machine reaches the application: creating the administrator then asks for no setup code.
    pub local_only: bool,
    pub guests: bool,
}

#[derive(Debug, Clone)]
pub struct PresetAccount {
    pub name: String,
    pub secret: Secret,
    pub admin: bool,
}

#[derive(Clone)]
pub enum Secret {
    Password(String),
    /// A bcrypt hash.
    Hash(String),
}

impl std::fmt::Debug for Secret {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Secret")
    }
}

#[derive(Debug, Clone)]
pub struct OidcAuth {
    pub provider: OidcSettings,
    /// The address people reach the application at (`https://code.example.com`).
    pub public_url: String,
    /// Emails or subjects of the administrators.
    pub admins: Vec<String>,
    /// Whether the application can be tried without an account, in a space shared by all guests.
    pub guests: bool,
}

/// How long a project of the guests is kept.
const GUEST_LIFE: Duration = Duration::from_secs(7 * 24 * 60 * 60);
const SWEEP_EVERY: Duration = Duration::from_secs(60 * 60);

/// Builds the server: the adapters, the services on top of them, and the routes on top of those.
pub fn router(settings: Settings) -> Result<Router, model::ProjectError> {
    let provider = match &settings.auth {
        AuthSettings::Disabled | AuthSettings::Accounts(_) => None,
        AuthSettings::Oidc(auth) => {
            Some(Arc::new(OidcProvider::new(auth.provider.clone())) as Arc<dyn IdentityProvider>)
        }
    };
    assemble(settings, provider)
}

/// `router` with the identity provider given: the tests bring their own.
fn assemble(
    settings: Settings,
    provider: Option<Arc<dyn IdentityProvider>>,
) -> Result<Router, model::ProjectError> {
    // the plugins everyone shares: the defaults, then those kept in the plugins folder
    let shared_plugins: Arc<dyn PluginStore> =
        Arc::new(FilePlugins::new(settings.plugins_dir.clone()));
    let restored = Plugins::new(shared_plugins, None).restore();
    if restored > 0 {
        tracing::info!("plugins: {restored} language plugin(s) added from the plugins folder");
    }
    let vault = load_vault(&settings.vault_config)
        .unwrap_or_else(|error| panic!("the vault configuration cannot be read: {error}"));

    let mut hosts = settings.allowed_hosts.clone();
    let (gate, public_url) = match (&settings.auth, provider) {
        (AuthSettings::Oidc(auth), Some(provider)) => (
            Gate::Guarded {
                way: Way::Provider {
                    provider,
                    admins: auth.admins.clone(),
                },
                guests: auth.guests,
            },
            Some(auth.public_url.trim_end_matches('/').to_owned()),
        ),
        (AuthSettings::Accounts(auth), _) => (
            Gate::Guarded {
                way: accounts_way(auth)?,
                guests: auth.guests,
            },
            auth.public_url
                .as_deref()
                .map(|url| url.trim_end_matches('/').to_owned()),
        ),
        _ => (Gate::Open, None),
    };
    // the server is reached under its public name
    hosts.extend(public_url.as_deref().and_then(host_of));

    let explorer = match settings.workspace.clone() {
        Some(workspace) => Explorer::in_workspace(workspace),
        None => Explorer::new(settings.repo_root.clone()),
    };
    let access = Access::new(gate);
    let guests = access.guests();
    let local = !access.guarded();
    let secrets: Arc<dyn port::Secrets> = Arc::new(KeyringSecrets);
    let spaces = Arc::new(Spaces::new(Box::new(move |id| {
        build_space(&settings, &vault, &secrets, id)
    })));
    if local {
        // opened at once, so that a catalogue that cannot be read stops the start
        spaces.get(LOCAL_SPACE)?;
    }
    if guests {
        expire_guests(Arc::clone(&spaces));
    }
    let services = Services {
        access,
        spaces,
        explorer,
        hosts: HostPolicy::allowing(hosts),
        public_url,
    };
    Ok(api::router(services))
}

/// The accounts of the server, with those given by the settings written over what was kept.
fn accounts_way(auth: &AccountAuth) -> Result<Way, model::ProjectError> {
    let failed = |error: service::AccessError| model::ProjectError::Storage(error.to_string());
    let store: Arc<dyn port::AccountStore> = Arc::new(FileAccounts::new(auth.accounts.clone()));
    for given in &auth.preset {
        match &given.secret {
            Secret::Password(password) => {
                set_account(store.as_ref(), &given.name, password, given.admin)
            }
            Secret::Hash(hash) => {
                keep_account(store.as_ref(), &given.name, hash.clone(), given.admin)
            }
        }
        .map_err(failed)?;
    }
    let has_admin = store
        .all()
        .map_err(model::ProjectError::Storage)?
        .iter()
        .any(|account| account.admin);
    let local = auth.local_only
        && auth
            .public_url
            .as_deref()
            .and_then(host_of)
            .is_none_or(|host| matches!(host.as_str(), "localhost" | "127.0.0.1" | "[::1]"));
    let setup_code = if has_admin || local {
        None
    } else {
        let code = token().map_err(failed)?[..16].to_owned();
        tracing::warn!("no administrator yet: create one in the viewer with the setup code {code}");
        Some(code)
    };
    Ok(Way::Accounts { store, setup_code })
}

fn host_of(url: &str) -> Option<String> {
    let authority = url.split_once("://")?.1.split('/').next()?;
    let name = match authority.strip_prefix('[') {
        Some(rest) => format!("[{}]", rest.split(']').next()?),
        None => authority.split(':').next()?.to_owned(),
    };
    Some(name)
}

/// The folders a space is made of.
struct SpaceFolders {
    projects: PathBuf,
    catalogue: CatalogueBackend,
    layouts: PathBuf,
    filters: PathBuf,
    styles: PathBuf,
    plugins: PathBuf,
}

impl SpaceFolders {
    /// The local space is the folders of the settings; every other one has its own under `spaces_dir`.
    fn of(settings: &Settings, id: &str) -> Self {
        if id == LOCAL_SPACE {
            return Self {
                projects: settings.data_dir.clone(),
                catalogue: settings.catalogue.clone(),
                layouts: settings.layouts_dir.clone(),
                filters: settings.filters_dir.clone(),
                styles: settings.profiles_dir.clone(),
                plugins: settings.plugins_dir.clone(),
            };
        }
        let root = settings.spaces_dir.join(id);
        Self {
            projects: root.join("projects"),
            catalogue: match settings.catalogue {
                CatalogueBackend::Files => CatalogueBackend::Files,
                CatalogueBackend::Sqlite(_) => CatalogueBackend::Sqlite(root.join("catalogue.db")),
            },
            layouts: root.join("layouts"),
            filters: root.join("filters"),
            styles: root.join("styles"),
            plugins: root.join("plugins"),
        }
    }
}

/// The services of one space, over its own folders. Its settings start as the shipped ones.
fn build_space(
    settings: &Settings,
    vault: &Config,
    secrets: &Arc<dyn port::Secrets>,
    id: &str,
) -> Result<Space, model::ProjectError> {
    let storage = |error: std::io::Error| model::ProjectError::Storage(error.to_string());
    let folders = SpaceFolders::of(settings, id);
    let owner = (id != LOCAL_SPACE).then(|| id.to_owned());
    std::fs::create_dir_all(&folders.projects).map_err(storage)?;
    let projects = Arc::new(FileProjects::new(folders.projects));
    let files: Arc<dyn ProjectFiles> = projects.clone();
    let catalogue: Arc<dyn Catalogue> = match &folders.catalogue {
        CatalogueBackend::Files => projects,
        CatalogueBackend::Sqlite(path) => Arc::new(SqliteCatalogue::open(path)?),
    };

    let plugins = Plugins::new(Arc::new(FilePlugins::new(folders.plugins)), owner.clone());
    let (vault, secrets) = match &owner {
        None => (vault.clone(), Arc::clone(secrets)),
        Some(id) => {
            plugins.restore();
            let own = settings.spaces_dir.join(id).join("vault.yaml");
            if !own.exists() {
                std::fs::copy(&settings.vault_config, &own).map_err(storage)?;
            }
            (
                load_vault(&own)
                    .map_err(|error| model::ProjectError::Storage(error.to_string()))?,
                Arc::new(ScopedSecrets::new(Arc::clone(secrets), id)) as Arc<dyn port::Secrets>,
            )
        }
    };

    let library = Library::new(catalogue, Arc::clone(&files));
    let indexed = library.index_missing();
    if indexed > 0 {
        tracing::info!("catalogue: {indexed} project(s) added from the data folder");
    }
    let git: Arc<dyn port::GitFetcher> = Arc::new(GitCli::new());
    let live = Live::with_git(library.clone(), Arc::clone(&git), owner.clone());
    let refresher = Refresher::new(library.clone(), live.clone(), owner.clone());

    let yaml = |dir: &std::path::Path, seeds| -> Result<Arc<dyn DocumentStore>, _> {
        YamlStore::open(dir, seeds)
            .map(|store| Arc::new(store) as Arc<dyn DocumentStore>)
            .map_err(storage)
    };
    Ok(Space {
        projects: ProjectService::new(
            library.clone(),
            files,
            refresher,
            live.clone(),
            Arc::clone(&secrets),
        ),
        jobs: Jobs::new(
            library,
            settings.repo_root.clone(),
            live.clone(),
            git,
            secrets,
            vault,
            owner,
        )
        .reaching_the_machine_as(settings.machine_host.clone()),
        live,
        plugins,
        layouts: yaml(&folders.layouts, LAYOUT_SEEDS)?,
        filters: yaml(&folders.filters, FILTER_SEEDS)?,
        styles: yaml(&folders.styles, PROFILE_SEEDS)?,
    })
}

/// Removes, now and then, the old projects of the guest space.
fn expire_guests(spaces: Arc<Spaces>) {
    std::thread::spawn(move || {
        loop {
            match spaces.get(GUEST_SPACE) {
                Ok(space) => {
                    let limit = SystemTime::now()
                        .duration_since(UNIX_EPOCH)
                        .map_or(0, |now| now.saturating_sub(GUEST_LIFE).as_secs());
                    space.projects.expire(&crate::graph::rfc3339_utc(limit));
                }
                Err(error) => tracing::warn!("the guest space cannot be opened: {error}"),
            }
            std::thread::sleep(SWEEP_EVERY);
        }
    });
}
