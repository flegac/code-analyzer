//! The adapters: each implements ports with one technology. Nothing outside `server/mod.rs` names them.

mod files;
mod git_cli;
mod plugin_files;
mod secrets;
mod sqlite;
mod yaml;

pub use files::FileProjects;
pub use git_cli::GitCli;
pub use plugin_files::FilePlugins;
pub use secrets::KeyringSecrets;
#[cfg(test)]
pub use secrets::MemorySecrets;
pub use sqlite::SqliteCatalogue;
pub use yaml::{FILTER_SEEDS, LAYOUT_SEEDS, PROFILE_SEEDS, YamlStore};
