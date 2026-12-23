//! The live sessions over HTTP: files, graph, sources, syntax trees of a project opened in memory (read only).

use std::sync::Arc;

use axum::extract::{Path as UrlPath, Query};
use axum::routing::get;
use axum::{Extension, Json, Router};
use serde::Deserialize;
use serde_json::{Value, json};

use super::AppState;
use super::error::{ApiError, ApiResult};
use crate::incremental::{CstNode, NodeSource, WorkspaceError};
use crate::server::service::{LiveProject, Space};

pub(super) fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/live/{name}/graph", get(live_graph))
        .route("/api/live/{name}/source/{*path}", get(live_source))
        .route("/api/live/{name}/cst/{*path}", get(live_cst))
        .route("/api/live/{name}/node", get(live_node))
}

async fn live_project(space: &Space, name: &str) -> ApiResult<Arc<LiveProject>> {
    Ok(space.live.open(name).await?)
}

/// The graph as the live session has it now, with the revision deltas are counted from.
async fn live_graph(
    Extension(space): Extension<Arc<Space>>,
    UrlPath(name): UrlPath<String>,
) -> ApiResult<Json<Value>> {
    let project = live_project(&space, &name).await?;
    let (revision, graph) = project
        .read(|workspace| (workspace.revision(), workspace.graph().clone()))
        .await;
    Ok(Json(json!({ "revision": revision, "graph": graph })))
}

async fn live_source(
    Extension(space): Extension<Arc<Space>>,
    UrlPath((name, path)): UrlPath<(String, String)>,
) -> ApiResult<String> {
    let project = live_project(&space, &name).await?;
    let wanted = path.clone();
    let text = project
        .read(move |workspace| workspace.source(&wanted).map(str::to_owned))
        .await;
    text.ok_or_else(|| ApiError::from(WorkspaceError::UnknownFile(path)))
}

#[derive(Debug, Deserialize)]
struct CstQuery {
    depth: Option<usize>,
}

const DEFAULT_CST_DEPTH: usize = 64;
const MAX_CST_DEPTH: usize = 256;

/// The concrete syntax tree of a file as the live session has it now.
async fn live_cst(
    Extension(space): Extension<Arc<Space>>,
    UrlPath((name, path)): UrlPath<(String, String)>,
    Query(query): Query<CstQuery>,
) -> ApiResult<Json<CstNode>> {
    let project = live_project(&space, &name).await?;
    let depth = query.depth.unwrap_or(DEFAULT_CST_DEPTH).min(MAX_CST_DEPTH);
    let wanted = path.clone();
    let tree = project
        .read(move |workspace| workspace.cst(&wanted, depth))
        .await;
    tree.map(Json)
        .ok_or_else(|| ApiError::from(WorkspaceError::UnknownFile(path)))
}

#[derive(Debug, Deserialize)]
struct NodeQuery {
    id: String,
}

/// The lines of a node (the whole file for a module), as text and as the byte range they cover.
async fn live_node(
    Extension(space): Extension<Arc<Space>>,
    UrlPath(name): UrlPath<String>,
    Query(query): Query<NodeQuery>,
) -> ApiResult<Json<NodeSource>> {
    let project = live_project(&space, &name).await?;
    let source = project
        .read(move |workspace| workspace.node_source(&query.id))
        .await?;
    Ok(Json(source))
}
