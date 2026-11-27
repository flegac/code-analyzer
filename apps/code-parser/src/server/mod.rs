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

use self::adapter::{
    FILTER_SEEDS, FilePlugins, FileProjects, GitCli, KeyringSecrets, LAYOUT_SEEDS, PROFILE_SEEDS,
    SqliteCatalogue, YamlStore,
};
use self::api::{Catalogues, HostPolicy, Router, Services};
use self::port::{Catalogue, DocumentStore, PluginStore, ProjectFiles};
use self::service::{Explorer, Jobs, Library, Live, Plugins, ProjectService, Refresher};
use crate::graph::vault::load as load_vault;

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
}

/// Builds the server: the adapters, the services on top of them, and the routes on top of those.
pub fn router(settings: Settings) -> Result<Router, model::ProjectError> {
    let projects = Arc::new(FileProjects::new(settings.data_dir));
    let files: Arc<dyn ProjectFiles> = projects.clone();
    let catalogue: Arc<dyn Catalogue> = match &settings.catalogue {
        CatalogueBackend::Files => projects,
        CatalogueBackend::Sqlite(path) => Arc::new(SqliteCatalogue::open(path)?),
    };

    let plugin_store: Arc<dyn PluginStore> = Arc::new(FilePlugins::new(settings.plugins_dir));
    let plugins = Plugins::new(plugin_store);
    let restored = plugins.restore();
    if restored > 0 {
        tracing::info!("plugins: {restored} language plugin(s) added from the plugins folder");
    }

    let library = Library::new(catalogue, Arc::clone(&files));
    let indexed = library.index_missing();
    if indexed > 0 {
        tracing::info!("catalogue: {indexed} project(s) added from the data folder");
    }
    let git: Arc<dyn port::GitFetcher> = Arc::new(GitCli::new());
    let live = Live::with_git(library.clone(), Arc::clone(&git));
    let refresher = Refresher::new(library.clone(), live.clone());
    let secrets: Arc<dyn port::Secrets> = Arc::new(KeyringSecrets);
    let vault = load_vault(&settings.vault_config)
        .unwrap_or_else(|error| panic!("the vault configuration cannot be read: {error}"));
    let services = Services {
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
        ),
        live,
        explorer: match settings.workspace {
            Some(workspace) => Explorer::in_workspace(workspace),
            None => Explorer::new(settings.repo_root),
        },
        plugins,
        hosts: HostPolicy::allowing(settings.allowed_hosts),
    };

    let yaml = |dir: &std::path::Path, seeds, what: &str| -> Arc<dyn DocumentStore> {
        Arc::new(
            YamlStore::open(dir, seeds)
                .unwrap_or_else(|error| panic!("the {what} folder cannot be created: {error}")),
        )
    };
    Ok(api::router(
        services,
        Catalogues {
            layouts: yaml(&settings.layouts_dir, LAYOUT_SEEDS, "layouts"),
            filters: yaml(&settings.filters_dir, FILTER_SEEDS, "filters"),
            styles: yaml(&settings.profiles_dir, PROFILE_SEEDS, "display profiles"),
        },
    ))
}
