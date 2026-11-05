//! The file explorer and the analysis jobs over HTTP.

use std::path::PathBuf;

use axum::extract::{Path as UrlPath, Query, State};
use axum::http::StatusCode;
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{Value, json};

use super::error::{ApiError, ApiResult};
use super::{AppState, blocking};
use crate::server::service::{Explorer, Job, Listing, ParseRequest, Place};

pub(super) fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/browse", get(browse_folder))
        .route("/api/places", get(places))
        .route("/api/parse", post(parse))
        .route("/api/jobs", get(list_jobs))
        .route("/api/jobs/{id}", get(get_job))
}

#[derive(Debug, Deserialize)]
struct BrowseQuery {
    path: Option<String>,
}

/// Sub-folders of an absolute folder (by default the one next to the repository), for the file explorer.
async fn browse_folder(
    State(state): State<AppState>,
    Query(query): Query<BrowseQuery>,
) -> ApiResult<Json<Listing>> {
    let path = match query.path.as_deref().filter(|path| !path.is_empty()) {
        Some(path) => PathBuf::from(path),
        None => state.explorer.start(),
    };
    if !path.is_absolute() {
        return Err(ApiError::new(
            StatusCode::BAD_REQUEST,
            "the path must be absolute",
        ));
    }
    let listing = blocking(move || Explorer::list(&path))
        .await
        .map_err(|error| ApiError::new(StatusCode::NOT_FOUND, error.to_string()))?;
    Ok(Json(listing))
}

async fn places(State(state): State<AppState>) -> Json<Vec<Place>> {
    let explorer = state.explorer.clone();
    Json(blocking(move || explorer.places()).await)
}

async fn parse(
    State(state): State<AppState>,
    Json(request): Json<ParseRequest>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let jobs = state.jobs.clone();
    let job = blocking(move || jobs.start(&request)).await?;
    Ok((
        StatusCode::ACCEPTED,
        Json(json!({ "id": job.id, "name": job.name })),
    ))
}

async fn list_jobs(State(state): State<AppState>) -> Json<Vec<Job>> {
    Json(state.jobs.all())
}

async fn get_job(
    State(state): State<AppState>,
    UrlPath(id): UrlPath<String>,
) -> ApiResult<Json<Job>> {
    state
        .jobs
        .get(&id)
        .map(Json)
        .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "unknown job"))
}
