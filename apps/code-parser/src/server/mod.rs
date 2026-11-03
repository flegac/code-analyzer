//! REST backend of the viewer: parses code bases on demand and manages the catalogue of graphs.

mod api;
pub mod browse;
pub mod catalog;
pub mod jobs;
pub mod live;
pub mod refresh;
mod ws;
pub mod yaml_store;

use std::path::PathBuf;

pub use api::router;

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
