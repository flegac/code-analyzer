//! The language plugins over HTTP: the languages the parser knows, and adding one at run time from its archive.

use std::sync::Arc;

use axum::body::Bytes;
use axum::extract::{DefaultBodyLimit, Path as UrlPath};
use axum::http::{StatusCode, header};
use axum::middleware;
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::{Extension, Json, Router};

use super::error::ApiResult;
use super::{AppState, auth, blocking};
use crate::lang::PluginInfo;
use crate::server::service::{PluginDetail, Space};

/// A plugin carries its grammar, which weighs a few megabytes.
const MAX_ARCHIVE: usize = 64 * 1024 * 1024;

pub(super) fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/plugins", get(list_plugins).post(add_plugin))
        .route(
            "/api/plugins/{id}",
            get(get_plugin).put(replace_plugin).delete(remove_plugin),
        )
        .route("/api/plugins/{id}/archive", get(get_archive))
        .layer(DefaultBodyLimit::max(MAX_ARCHIVE))
        .route_layer(middleware::from_fn(auth::settings_to_change))
}

async fn list_plugins(Extension(space): Extension<Arc<Space>>) -> Json<Vec<PluginInfo>> {
    let plugins = space.plugins.clone();
    Json(blocking(move || plugins.list()).await)
}

async fn get_plugin(
    Extension(space): Extension<Arc<Space>>,
    UrlPath(id): UrlPath<String>,
) -> ApiResult<Json<PluginDetail>> {
    let plugins = space.plugins.clone();
    Ok(Json(blocking(move || plugins.detail(&id)).await?))
}

/// Adds a plugin, or replaces the one with the same id; the body is the zip archive.
async fn add_plugin(
    Extension(space): Extension<Arc<Space>>,
    archive: Bytes,
) -> ApiResult<(StatusCode, Json<PluginInfo>)> {
    let plugins = space.plugins.clone();
    let info = blocking(move || plugins.install(&archive, None)).await?;
    Ok((StatusCode::CREATED, Json(info)))
}

/// Replaces a plugin: the archive has to be that plugin.
async fn replace_plugin(
    Extension(space): Extension<Arc<Space>>,
    UrlPath(id): UrlPath<String>,
    archive: Bytes,
) -> ApiResult<Json<PluginInfo>> {
    let plugins = space.plugins.clone();
    Ok(Json(
        blocking(move || plugins.install(&archive, Some(&id))).await?,
    ))
}

/// Removes a plugin added at run time, or restores the default language it replaced.
async fn remove_plugin(
    Extension(space): Extension<Arc<Space>>,
    UrlPath(id): UrlPath<String>,
) -> ApiResult<Json<PluginInfo>> {
    let plugins = space.plugins.clone();
    Ok(Json(blocking(move || plugins.remove(&id)).await?))
}

async fn get_archive(
    Extension(space): Extension<Arc<Space>>,
    UrlPath(id): UrlPath<String>,
) -> ApiResult<Response> {
    let plugins = space.plugins.clone();
    let archive = blocking({
        let id = id.clone();
        move || plugins.archive(&id)
    })
    .await?;
    Ok((
        [
            (header::CONTENT_TYPE, "application/zip".to_owned()),
            (
                header::CONTENT_DISPOSITION,
                format!("attachment; filename=\"{id}.zip\""),
            ),
        ],
        archive,
    )
        .into_response())
}
