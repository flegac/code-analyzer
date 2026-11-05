//! The live sessions over HTTP: files, graph, sources, syntax trees and edits of a project opened in memory.

use std::sync::Arc;

use axum::extract::{Path as UrlPath, Query, State};
use axum::http::StatusCode;
use axum::routing::{get, patch, post};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{Value, json};

use super::AppState;
use super::error::{ApiError, ApiResult};
use crate::incremental::{
    Change, CstNode, Diagnostic, FileInfo, NodeSource, TextEdit, WorkspaceError,
};
use crate::server::service::LiveProject;

pub(super) fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/live/{name}/files", get(live_files))
        .route("/api/live/{name}/graph", get(live_graph))
        .route("/api/live/{name}/source/{*path}", get(live_source))
        .route("/api/live/{name}/cst/{*path}", get(live_cst))
        .route(
            "/api/live/{name}/node",
            get(live_node).put(live_replace_node),
        )
        .route("/api/live/{name}/check", post(live_check))
        .route(
            "/api/live/{name}/files/{*path}",
            patch(live_edit).put(live_replace).post(live_create),
        )
}

async fn live_project(state: &AppState, name: &str) -> ApiResult<Arc<LiveProject>> {
    Ok(state.live.open(name).await?)
}

async fn live_files(
    State(state): State<AppState>,
    UrlPath(name): UrlPath<String>,
) -> ApiResult<Json<Vec<FileInfo>>> {
    let project = live_project(&state, &name).await?;
    Ok(Json(project.read(|workspace| workspace.files()).await))
}

/// The graph as the live session has it now, with the revision deltas are counted from.
async fn live_graph(
    State(state): State<AppState>,
    UrlPath(name): UrlPath<String>,
) -> ApiResult<Json<Value>> {
    let project = live_project(&state, &name).await?;
    let (revision, graph) = project
        .read(|workspace| (workspace.revision(), workspace.graph().clone()))
        .await;
    Ok(Json(json!({ "revision": revision, "graph": graph })))
}

async fn live_source(
    State(state): State<AppState>,
    UrlPath((name, path)): UrlPath<(String, String)>,
) -> ApiResult<String> {
    let project = live_project(&state, &name).await?;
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
    State(state): State<AppState>,
    UrlPath((name, path)): UrlPath<(String, String)>,
    Query(query): Query<CstQuery>,
) -> ApiResult<Json<CstNode>> {
    let project = live_project(&state, &name).await?;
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
    State(state): State<AppState>,
    UrlPath(name): UrlPath<String>,
    Query(query): Query<NodeQuery>,
) -> ApiResult<Json<NodeSource>> {
    let project = live_project(&state, &name).await?;
    let source = project
        .read(move |workspace| workspace.node_source(&query.id))
        .await?;
    Ok(Json(source))
}

#[derive(Debug, Deserialize)]
struct NodeBody {
    /// What the caller read: the replacement is refused if the node reads otherwise now.
    original: String,
    text: String,
}

async fn live_replace_node(
    State(state): State<AppState>,
    UrlPath(name): UrlPath<String>,
    Query(query): Query<NodeQuery>,
    Json(body): Json<NodeBody>,
) -> ApiResult<Json<Value>> {
    let project = live_project(&state, &name).await?;
    let id = query.id;
    let target = id.clone();
    let change = state
        .live
        .mutate(&project, move |workspace| {
            workspace.replace_node(&target, &body.original, &body.text)
        })
        .await?;
    // the lines the node covers have moved: hand the caller the new ones
    let source = project
        .read(move |workspace| workspace.node_source(&id).ok())
        .await;
    Ok(Json(json!({ "change": change, "node": source })))
}

#[derive(Debug, Deserialize)]
struct CheckBody {
    path: String,
    changes: Vec<TextEdit>,
}

/// Syntax problems a file would have with the edits applied; nothing is written.
async fn live_check(
    State(state): State<AppState>,
    UrlPath(name): UrlPath<String>,
    Json(body): Json<CheckBody>,
) -> ApiResult<Json<Vec<Diagnostic>>> {
    let project = live_project(&state, &name).await?;
    let diagnostics = project
        .read(move |workspace| workspace.check(&body.path, &body.changes))
        .await?;
    Ok(Json(diagnostics))
}

#[derive(Debug, Deserialize)]
struct EditBody {
    changes: Vec<TextEdit>,
}

#[derive(Debug, Deserialize)]
struct TextBody {
    text: String,
}

/// Applies edits (UTF-8 byte offsets) to a file, in memory and on disk.
async fn live_edit(
    State(state): State<AppState>,
    UrlPath((name, path)): UrlPath<(String, String)>,
    Json(body): Json<EditBody>,
) -> ApiResult<Json<Change>> {
    let project = live_project(&state, &name).await?;
    let change = state
        .live
        .mutate(&project, move |workspace| {
            workspace.edit(&path, &body.changes)
        })
        .await?;
    Ok(Json(change))
}

async fn live_replace(
    State(state): State<AppState>,
    UrlPath((name, path)): UrlPath<(String, String)>,
    Json(body): Json<TextBody>,
) -> ApiResult<Json<Change>> {
    let project = live_project(&state, &name).await?;
    let change = state
        .live
        .mutate(&project, move |workspace| {
            workspace.replace(&path, &body.text)
        })
        .await?;
    Ok(Json(change))
}

async fn live_create(
    State(state): State<AppState>,
    UrlPath((name, path)): UrlPath<(String, String)>,
    Json(body): Json<TextBody>,
) -> ApiResult<(StatusCode, Json<Change>)> {
    let project = live_project(&state, &name).await?;
    let change = state
        .live
        .mutate(&project, move |workspace| {
            workspace.create(&path, &body.text)
        })
        .await?;
    Ok((StatusCode::CREATED, Json(change)))
}
