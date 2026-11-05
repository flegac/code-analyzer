//! The adapters: each implements ports with one technology. Nothing outside `server/mod.rs` names them.

mod files;
mod sqlite;
mod yaml;

pub use files::FileProjects;
pub use sqlite::SqliteCatalogue;
pub use yaml::{FILTER_SEEDS, LAYOUT_SEEDS, PROFILE_SEEDS, YamlStore};
