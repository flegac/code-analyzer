//! REST backend of the viewer: parses code bases on demand and manages the catalogue of graphs.
//!
//! Four layers, each knowing only the one below it:
//! - `model`: the entries of the catalogue and the errors, no behaviour;
//! - `store`: what is remembered, behind traits (`Catalogue`, `ProjectFiles`, `DocumentStore`) with files for now;
//! - `service`: the use cases (projects, live sessions, jobs, refresh, explorer), which know no HTTP;
//! - `api`: the HTTP routes. This module is the composition root, the one place that picks the implementations.

mod api;
pub mod model;
pub mod service;
pub mod store;

use std::path::PathBuf;
use std::sync::Arc;

use self::api::{Catalogues, Router, Services};
use self::service::{Explorer, Jobs, Live, ProjectService, Refresher};
use self::store::{
    Catalogue, DocumentStore, FILTER_SEEDS, FileProjects, LAYOUT_SEEDS, PROFILE_SEEDS,
    ProjectFiles, YamlStore,
};

#[derive(Debug, Clone)]
pub struct Settings {
    /// Folder holding one sub-folder per project.
    pub data_dir: PathBuf,
    /// Folder holding one yaml file per placement (how the nodes and the clusters are laid out).
    pub layouts_dir: PathBuf,
    /// Folder holding one yaml file per filter (which nodes, links and labels are shown).
    pub filters_dir: PathBuf,
    /// Folder holding one yaml file per style (a saved look of the nodes, links and labels).
    pub profiles_dir: PathBuf,
    /// Base of the relative folders given to `/api/parse`.
    pub repo_root: PathBuf,
}

/// Builds the server: the stores, the services on top of them, and the routes on top of those.
pub fn router(settings: Settings) -> Router {
    let projects = Arc::new(FileProjects::new(settings.data_dir));
    let catalogue: Arc<dyn Catalogue> = projects.clone();
    let files: Arc<dyn ProjectFiles> = projects;

    let live = Live::new(Arc::clone(&catalogue), Arc::clone(&files));
    let refresher = Refresher::new(Arc::clone(&catalogue), Arc::clone(&files), live.clone());
    let services = Services {
        projects: ProjectService::new(
            Arc::clone(&catalogue),
            Arc::clone(&files),
            refresher,
            live.clone(),
        ),
        jobs: Jobs::new(catalogue, files, settings.repo_root.clone(), live.clone()),
        live,
        explorer: Explorer::new(settings.repo_root),
    };

    let yaml = |dir: &std::path::Path, seeds, what: &str| -> Arc<dyn DocumentStore> {
        Arc::new(
            YamlStore::open(dir, seeds)
                .unwrap_or_else(|error| panic!("the {what} folder cannot be created: {error}")),
        )
    };
    api::router(
        services,
        Catalogues {
            layouts: yaml(&settings.layouts_dir, LAYOUT_SEEDS, "layouts"),
            filters: yaml(&settings.filters_dir, FILTER_SEEDS, "filters"),
            styles: yaml(&settings.profiles_dir, PROFILE_SEEDS, "display profiles"),
        },
    )
}
