//! The use cases of the server: they work on the stores through their traits and know nothing of HTTP.

mod access;
mod browse;
mod jobs;
mod library;
mod live;
mod plugins;
mod projects;
mod refresh;
mod spaces;

pub use access::{Access, AccessError, Gate, SESSION_LIFE, Way, keep_account, set_account, token};
pub use browse::{Explorer, Folder, Listing, Place};
pub use jobs::{Job, Jobs, ParseRequest, StartError};
pub use library::Library;
pub use live::{Live, LiveError, LiveEvent, LiveProject};
pub use plugins::{PluginDetail, Plugins};
pub use projects::ProjectService;
pub use refresh::Refresher;
pub use spaces::{Space, Spaces};
