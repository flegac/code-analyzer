//! The adapters: each implements ports with one technology. Nothing outside `server/mod.rs` names them.

mod accounts;
mod files;
mod git_cli;
mod oidc;
mod plugin_files;
mod secrets;
mod sqlite;
mod yaml;

pub use accounts::FileAccounts;
pub use files::FileProjects;
pub use git_cli::GitCli;
pub use oidc::{OidcProvider, OidcSettings};
pub use plugin_files::FilePlugins;
#[cfg(test)]
pub use secrets::MemorySecrets;
pub use secrets::{KeyringSecrets, ScopedSecrets};
pub use sqlite::SqliteCatalogue;
pub use yaml::{FILTER_SEEDS, LAYOUT_SEEDS, PROFILE_SEEDS, YamlStore};
