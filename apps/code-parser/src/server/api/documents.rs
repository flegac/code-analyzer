//! The catalogues of yaml documents (placements, filters, styles) over HTTP; one set of routes serves each of them.

use std::sync::Arc;

use axum::extract::FromRequestParts;
use axum::http::request::Parts;
use axum::middleware;

use axum::extract::Path as UrlPath;
use axum::http::{StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::{Extension, Json, Router};
use serde_json::Value;

use super::error::{ApiError, ApiResult};
use super::{AppState, auth, blocking};
use crate::server::model::DocumentSummary;
use crate::server::port::DocumentStore;
use crate::server::service::Space;

/// The catalogue of a space these routes serve.
type Pick = fn(&Space) -> &Arc<dyn DocumentStore>;

pub(super) fn routes(pick: Pick) -> Router<AppState> {
    Router::new()
        .route("/", get(list_entries))
        .route("/{id}", get(get_entry).put(put_entry).delete(delete_entry))
        .route("/{id}/yaml", get(get_entry_yaml).put(put_entry_yaml))
        .route_layer(middleware::from_fn(auth::settings_to_change))
        .layer(Extension(pick))
}

struct Store(Arc<dyn DocumentStore>);

impl<S: Send + Sync> FromRequestParts<S> for Store {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, _: &S) -> Result<Self, ApiError> {
        match (
            parts.extensions.get::<Arc<Space>>(),
            parts.extensions.get::<Pick>(),
        ) {
            (Some(space), Some(pick)) => Ok(Self(Arc::clone(pick(space)))),
            _ => Err(ApiError::new(StatusCode::UNAUTHORIZED, "sign in first")),
        }
    }
}

async fn list_entries(Store(store): Store) -> Json<Vec<DocumentSummary>> {
    Json(blocking(move || store.list()).await)
}

/// An entry as a json document.
async fn get_entry(Store(store): Store, UrlPath(id): UrlPath<String>) -> ApiResult<Json<Value>> {
    Ok(Json(blocking(move || store.read(&id)).await?))
}

/// Saves an entry given as a json document.
async fn put_entry(
    Store(store): Store,
    UrlPath(id): UrlPath<String>,
    Json(document): Json<Value>,
) -> ApiResult<Json<Value>> {
    blocking(move || store.write(&id, &document).map(|()| document))
        .await
        .map(Json)
        .map_err(ApiError::from)
}

async fn delete_entry(Store(store): Store, UrlPath(id): UrlPath<String>) -> ApiResult<StatusCode> {
    blocking(move || store.delete(&id)).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// The yaml file of an entry, as written.
async fn get_entry_yaml(Store(store): Store, UrlPath(id): UrlPath<String>) -> ApiResult<Response> {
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
    Store(store): Store,
    UrlPath(id): UrlPath<String>,
    text: String,
) -> ApiResult<StatusCode> {
    blocking(move || store.write_text(&id, &text)).await?;
    Ok(StatusCode::NO_CONTENT)
}
