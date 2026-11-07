//! What can go wrong with a live project.

use super::*;

#[derive(Debug)]
pub enum LiveError {
    Project(ProjectError),
    /// The project has no known source folder (it was never parsed, or by an older version).
    NoSource(String),
    Workspace(WorkspaceError),
    Watch(String),
    /// The repository of a git project could not be fetched.
    Fetch(String),
}

impl fmt::Display for LiveError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Project(error) => fmt::Display::fmt(error, formatter),
            Self::NoSource(name) => write!(
                formatter,
                "{name:?} has no source folder on record: parse it again"
            ),
            Self::Workspace(error) => fmt::Display::fmt(error, formatter),
            Self::Watch(message) => write!(formatter, "cannot watch the folder: {message}"),
            Self::Fetch(message) => write!(
                formatter,
                "cannot fetch the repository to read its code: {message}"
            ),
        }
    }
}

impl std::error::Error for LiveError {}

impl From<ProjectError> for LiveError {
    fn from(error: ProjectError) -> Self {
        Self::Project(error)
    }
}

impl From<WorkspaceError> for LiveError {
    fn from(error: WorkspaceError) -> Self {
        Self::Workspace(error)
    }
}
