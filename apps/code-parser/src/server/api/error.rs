//! How the failures of the layers below are answered: a status and `{"detail": message}`.

use axum::Json;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use serde_json::json;

use crate::incremental::WorkspaceError;
use crate::lang::PluginError;
use crate::server::model::ProjectError;
use crate::server::model::{DocumentError, PluginsError};
use crate::server::service::{AccessError, LiveError, StartError};

/// An error answered as `{"detail": message}`.
#[derive(Debug)]
pub(super) struct ApiError(StatusCode, String);

pub(super) type ApiResult<T> = Result<T, ApiError>;

impl ApiError {
    pub(super) fn new(status: StatusCode, message: impl Into<String>) -> Self {
        Self(status, message.into())
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        (self.0, Json(json!({ "detail": self.1 }))).into_response()
    }
}

impl From<ProjectError> for ApiError {
    fn from(error: ProjectError) -> Self {
        let status = match error {
            ProjectError::InvalidName(_) => StatusCode::BAD_REQUEST,
            ProjectError::NotFound(_) => StatusCode::NOT_FOUND,
            ProjectError::Storage(_) => StatusCode::INTERNAL_SERVER_ERROR,
        };
        Self::new(status, error.to_string())
    }
}

impl From<PluginsError> for ApiError {
    fn from(error: PluginsError) -> Self {
        let status = match &error {
            PluginsError::Plugin(PluginError::Invalid(_))
            | PluginsError::Archive(_)
            | PluginsError::IdMismatch { .. } => StatusCode::BAD_REQUEST,
            PluginsError::Plugin(PluginError::NotFound(_)) => StatusCode::NOT_FOUND,
            PluginsError::Plugin(PluginError::Conflict(_)) => StatusCode::CONFLICT,
            PluginsError::Storage(_) => StatusCode::INTERNAL_SERVER_ERROR,
        };
        Self::new(status, error.to_string())
    }
}

impl From<AccessError> for ApiError {
    fn from(error: AccessError) -> Self {
        let status = match error {
            AccessError::Invalid(_) => StatusCode::BAD_REQUEST,
            AccessError::Throttled => StatusCode::TOO_MANY_REQUESTS,
            AccessError::Storage(_) => StatusCode::INTERNAL_SERVER_ERROR,
            AccessError::Disabled(_) => StatusCode::NOT_FOUND,
            AccessError::Expired => StatusCode::BAD_REQUEST,
            AccessError::Refused(_) => StatusCode::BAD_GATEWAY,
        };
        Self::new(status, error.to_string())
    }
}

impl From<StartError> for ApiError {
    fn from(error: StartError) -> Self {
        match error {
            StartError::Invalid(message) => Self::new(StatusCode::BAD_REQUEST, message),
            StartError::Forbidden(message) => Self::new(StatusCode::FORBIDDEN, message),
            StartError::Busy => Self::new(StatusCode::CONFLICT, "an analysis is already running"),
        }
    }
}

impl From<LiveError> for ApiError {
    fn from(error: LiveError) -> Self {
        let status = match &error {
            LiveError::Project(ProjectError::InvalidName(_)) => StatusCode::BAD_REQUEST,
            LiveError::Project(ProjectError::NotFound(_)) | LiveError::NoSource(_) => {
                StatusCode::NOT_FOUND
            }
            LiveError::Project(ProjectError::Storage(_)) | LiveError::Watch(_) => {
                StatusCode::INTERNAL_SERVER_ERROR
            }
            LiveError::Fetch(_) => StatusCode::BAD_GATEWAY,
            LiveError::Workspace(problem) => return Self::from(problem),
        };
        Self::new(status, error.to_string())
    }
}

impl From<&WorkspaceError> for ApiError {
    fn from(error: &WorkspaceError) -> Self {
        let status = match error {
            WorkspaceError::UnknownFile(_) | WorkspaceError::NotEditable(_) => {
                StatusCode::NOT_FOUND
            }
            WorkspaceError::InvalidEdit(_) | WorkspaceError::NotADirectory(_) => {
                StatusCode::BAD_REQUEST
            }
            WorkspaceError::Io(_) | WorkspaceError::Other(_) => StatusCode::INTERNAL_SERVER_ERROR,
        };
        Self::new(status, error.to_string())
    }
}

impl From<WorkspaceError> for ApiError {
    fn from(error: WorkspaceError) -> Self {
        Self::from(&error)
    }
}

impl From<DocumentError> for ApiError {
    fn from(error: DocumentError) -> Self {
        let status = match error {
            DocumentError::InvalidName(_) | DocumentError::Invalid(_) => StatusCode::BAD_REQUEST,
            DocumentError::NotFound(_) => StatusCode::NOT_FOUND,
            DocumentError::Io(_) => StatusCode::INTERNAL_SERVER_ERROR,
        };
        Self::new(status, error.to_string())
    }
}
