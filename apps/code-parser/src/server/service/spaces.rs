//! One space per user: its own projects, catalogue, settings, plugins, jobs and live sessions. Nothing is shared
//! between two spaces, so there is no ownership to check: a request only ever reaches the services of its space.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, PoisonError};

use super::{Jobs, Live, Plugins, ProjectService};
use crate::server::model::ProjectError;
use crate::server::port::DocumentStore;

/// The services of a space.
pub struct Space {
    pub projects: ProjectService,
    pub live: Live,
    pub jobs: Jobs,
    pub plugins: Plugins,
    pub layouts: Arc<dyn DocumentStore>,
    pub filters: Arc<dyn DocumentStore>,
    pub styles: Arc<dyn DocumentStore>,
}

/// Puts a space together from its id; the composition root provides it.
pub type BuildSpace = Box<dyn Fn(&str) -> Result<Space, ProjectError> + Send + Sync>;

/// The spaces opened so far.
pub struct Spaces {
    build: BuildSpace,
    open: Mutex<HashMap<String, Arc<Space>>>,
}

impl Spaces {
    pub fn new(build: BuildSpace) -> Self {
        Self {
            build,
            open: Mutex::default(),
        }
    }

    /// The space of `id`, put together on first use. Blocking.
    pub fn get(&self, id: &str) -> Result<Arc<Space>, ProjectError> {
        // held while building: a space is built once
        let mut open = self.open.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(space) = open.get(id) {
            return Ok(Arc::clone(space));
        }
        let space = Arc::new((self.build)(id)?);
        open.insert(id.to_owned(), Arc::clone(&space));
        Ok(space)
    }
}
