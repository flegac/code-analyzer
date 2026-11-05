//! The catalogues of yaml documents (placements, filters, styles) over HTTP; one set of routes serves each of them.

use std::sync::Arc;

use axum::extract::{Path as UrlPath, State};
use axum::http::{StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::{Json, Router};
use serde_json::Value;

use super::blocking;
use super::error::{ApiError, ApiResult};
use crate::server::model::DocumentSummary;
use crate::server::port::DocumentStore;

pub(super) fn routes(store: Arc<dyn DocumentStore>) -> Router {
    Router::new()
        .route("/", get(list_entries))
        .route("/{id}", get(get_entry).put(put_entry).delete(delete_entry))
        .route("/{id}/yaml", get(get_entry_yaml).put(put_entry_yaml))
        .with_state(store)
}

async fn list_entries(State(store): State<Arc<dyn DocumentStore>>) -> Json<Vec<DocumentSummary>> {
    Json(blocking(move || store.list()).await)
}

/// An entry as a json document.
async fn get_entry(
    State(store): State<Arc<dyn DocumentStore>>,
    UrlPath(id): UrlPath<String>,
) -> ApiResult<Json<Value>> {
    Ok(Json(blocking(move || store.read(&id)).await?))
}

/// Saves an entry given as a json document.
async fn put_entry(
    State(store): State<Arc<dyn DocumentStore>>,
    UrlPath(id): UrlPath<String>,
    Json(document): Json<Value>,
) -> ApiResult<Json<Value>> {
    blocking(move || store.write(&id, &document).map(|()| document))
        .await
        .map(Json)
        .map_err(ApiError::from)
}

async fn delete_entry(
    State(store): State<Arc<dyn DocumentStore>>,
    UrlPath(id): UrlPath<String>,
) -> ApiResult<StatusCode> {
    blocking(move || store.delete(&id)).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// The yaml file of an entry, as written.
async fn get_entry_yaml(
    State(store): State<Arc<dyn DocumentStore>>,
    UrlPath(id): UrlPath<String>,
) -> ApiResult<Response> {
    let text = blocking(move || store.read_text(&id)).await?;
    Ok((
        [
            (header::CONTENT_TYPE, "text/yaml; charset=utf-8"),
            (header::CACHE_CONTROL, "no-store"),
        ],
        text,
    )
        .into_response())
}

/// Saves the yaml text of an entry as it is.
async fn put_entry_yaml(
    State(store): State<Arc<dyn DocumentStore>>,
    UrlPath(id): UrlPath<String>,
    text: String,
) -> ApiResult<StatusCode> {
    blocking(move || store.write_text(&id, &text)).await?;
    Ok(StatusCode::NO_CONTENT)
}
