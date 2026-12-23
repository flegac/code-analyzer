//! The projects over HTTP: catalogue, graph, audits, config and documents.

use std::sync::Arc;

use axum::extract::{Path as UrlPath, Query};
use axum::http::StatusCode;
use axum::response::Response;
use axum::routing::get;
use axum::{Extension, Json, Router};
use serde::Deserialize;
use serde_json::{Map, Value, json};

use super::error::{ApiError, ApiResult};
use super::{AppState, blocking, json_document, require};
use crate::audit::{DigestOptions, Lens, catalogue};
use crate::server::model::{CatalogEntry, Principal};
use crate::server::service::Space;

pub(super) fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/projects", get(list_projects))
        .route(
            "/api/projects/{name}",
            get(get_project).delete(delete_project),
        )
        .route("/api/projects/{name}/graph", get(get_graph))
        .route("/api/projects/{name}/problems", get(get_problems))
        .route("/api/projects/{name}/report", get(get_report))
        .route("/api/audit/rules", get(audit_rules))
        .route(
            "/api/projects/{name}/config",
            get(get_config).put(put_config),
        )
        .route("/api/projects/{name}/files/{*path}", get(project_file))
}

async fn list_projects(Extension(space): Extension<Arc<Space>>) -> Json<Vec<CatalogEntry>> {
    let projects = space.projects.clone();
    Json(blocking(move || projects.list()).await)
}

async fn get_project(
    Extension(space): Extension<Arc<Space>>,
    UrlPath(name): UrlPath<String>,
) -> ApiResult<Json<CatalogEntry>> {
    let projects = space.projects.clone();
    Ok(Json(blocking(move || projects.entry(&name)).await?))
}

async fn get_graph(
    Extension(space): Extension<Arc<Space>>,
    UrlPath(name): UrlPath<String>,
) -> ApiResult<Response> {
    let projects = space.projects.clone();
    let bytes = blocking(move || projects.graph_document(&name)).await?;
    Ok(json_document(bytes))
}

#[derive(Debug, Deserialize)]
struct ProblemQuery {
    /// `data-oriented` (default), `structure`, `dead-code` or `data-vault`.
    lens: Option<String>,
    /// Audit the nodes of libraries too.
    #[serde(default)]
    external: bool,
}

/// The problem report of a project: what the rules of a lens find wrong in its graph.
async fn get_problems(
    Extension(space): Extension<Arc<Space>>,
    UrlPath(name): UrlPath<String>,
    Query(query): Query<ProblemQuery>,
) -> ApiResult<Response> {
    let text = query.lens.unwrap_or_else(|| "data-oriented".to_owned());
    let lens = Lens::parse(&text)
        .ok_or_else(|| ApiError::new(StatusCode::BAD_REQUEST, format!("unknown lens {text:?}")))?;
    let projects = space.projects.clone();
    let report = blocking(move || projects.problems(&name, lens, query.external)).await?;
    Ok(json_document(report))
}

#[derive(Debug, Deserialize)]
struct ReportQuery {
    /// Findings kept for each rule, the heaviest first.
    #[serde(rename = "perRule")]
    per_rule: Option<usize>,
    /// Audit the nodes of libraries too.
    #[serde(default)]
    external: bool,
}

/// The audits of every lens of a project as one digest (a `problem-digest/1`): data for a viewer to rank, filter and write up.
async fn get_report(
    Extension(space): Extension<Arc<Space>>,
    UrlPath(name): UrlPath<String>,
    Query(query): Query<ReportQuery>,
) -> ApiResult<Response> {
    let options = DigestOptions {
        per_rule: query
            .per_rule
            .unwrap_or(DigestOptions::default().per_rule)
            .clamp(1, 1000),
    };
    let projects = space.projects.clone();
    let document = blocking(move || projects.report(&name, options, query.external)).await?;
    Ok(json_document(document))
}

/// The catalogue of the rules of every lens: what each code means, for a viewer with no project open.
async fn audit_rules() -> Json<Value> {
    Json(Value::Array(
        Lens::ALL
            .into_iter()
            .map(|lens| json!({ "lens": lens.id(), "label": lens.label(), "summary": lens.summary(), "rules": catalogue(lens) }))
            .collect(),
    ))
}

async fn get_config(
    Extension(space): Extension<Arc<Space>>,
    UrlPath(name): UrlPath<String>,
) -> ApiResult<Json<Map<String, Value>>> {
    let projects = space.projects.clone();
    Ok(Json(blocking(move || projects.config(&name)).await?))
}

async fn put_config(
    Extension(space): Extension<Arc<Space>>,
    Extension(caller): Extension<Principal>,
    UrlPath(name): UrlPath<String>,
    Json(config): Json<Value>,
) -> ApiResult<Json<Value>> {
    require(caller.rights().settings, "change the settings of a project")?;
    let Value::Object(map) = &config else {
        return Err(ApiError::new(
            StatusCode::BAD_REQUEST,
            "the config must be an object",
        ));
    };
    let projects = space.projects.clone();
    let map = map.clone();
    blocking(move || projects.save_config(&name, &map)).await?;
    Ok(Json(config))
}

async fn delete_project(
    Extension(space): Extension<Arc<Space>>,
    Extension(caller): Extension<Principal>,
    UrlPath(name): UrlPath<String>,
) -> ApiResult<StatusCode> {
    require(caller.rights().delete, "delete a project")?;
    let projects = space.projects.clone();
    blocking(move || projects.delete(&name)).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// A json document of the project (such as a preset), never outside its folder.
async fn project_file(
    Extension(space): Extension<Arc<Space>>,
    UrlPath((name, path)): UrlPath<(String, String)>,
) -> ApiResult<Response> {
    let projects = space.projects.clone();
    let bytes = blocking(move || projects.document(&name, &path)).await?;
    Ok(json_document(bytes))
}
