//! The projects over HTTP: catalogue, graph, audits, config and documents.

use axum::extract::{Path as UrlPath, Query, State};
use axum::http::StatusCode;
use axum::response::Response;
use axum::routing::get;
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{Map, Value, json};

use super::error::{ApiError, ApiResult};
use super::{AppState, blocking, json_document};
use crate::audit::{DigestOptions, Notion, catalogue};
use crate::server::model::CatalogEntry;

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

async fn list_projects(State(state): State<AppState>) -> Json<Vec<CatalogEntry>> {
    let projects = state.projects.clone();
    Json(blocking(move || projects.list()).await)
}

async fn get_project(
    State(state): State<AppState>,
    UrlPath(name): UrlPath<String>,
) -> ApiResult<Json<CatalogEntry>> {
    let projects = state.projects.clone();
    Ok(Json(blocking(move || projects.entry(&name)).await?))
}

async fn get_graph(
    State(state): State<AppState>,
    UrlPath(name): UrlPath<String>,
) -> ApiResult<Response> {
    let projects = state.projects.clone();
    let bytes = blocking(move || projects.graph_document(&name)).await?;
    Ok(json_document(bytes))
}

#[derive(Debug, Deserialize)]
struct ProblemQuery {
    /// `data-oriented` (default), `hierarchy` or `dead-code`.
    notion: Option<String>,
    /// Audit the nodes of libraries too.
    #[serde(default)]
    external: bool,
}

/// The problem report of a project: what the rules of a notion find wrong in its graph.
async fn get_problems(
    State(state): State<AppState>,
    UrlPath(name): UrlPath<String>,
    Query(query): Query<ProblemQuery>,
) -> ApiResult<Response> {
    let text = query.notion.unwrap_or_else(|| "data-oriented".to_owned());
    let notion = Notion::parse(&text).ok_or_else(|| {
        ApiError::new(StatusCode::BAD_REQUEST, format!("unknown notion {text:?}"))
    })?;
    let projects = state.projects.clone();
    let report = blocking(move || projects.problems(&name, notion, query.external)).await?;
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

/// The audits of every notion of a project as one digest (a `problem-digest/1`): data for a viewer to rank, filter and write up.
async fn get_report(
    State(state): State<AppState>,
    UrlPath(name): UrlPath<String>,
    Query(query): Query<ReportQuery>,
) -> ApiResult<Response> {
    let options = DigestOptions {
        per_rule: query
            .per_rule
            .unwrap_or(DigestOptions::default().per_rule)
            .clamp(1, 1000),
    };
    let projects = state.projects.clone();
    let document = blocking(move || projects.report(&name, options, query.external)).await?;
    Ok(json_document(document))
}

/// The catalogue of the rules of every notion: what each code means, for a viewer with no project open.
async fn audit_rules() -> Json<Value> {
    Json(Value::Array(
        Notion::ALL
            .into_iter()
            .map(|notion| json!({ "notion": notion.id(), "label": notion.label(), "summary": notion.summary(), "rules": catalogue(notion) }))
            .collect(),
    ))
}

async fn get_config(
    State(state): State<AppState>,
    UrlPath(name): UrlPath<String>,
) -> ApiResult<Json<Map<String, Value>>> {
    let projects = state.projects.clone();
    Ok(Json(blocking(move || projects.config(&name)).await?))
}

async fn put_config(
    State(state): State<AppState>,
    UrlPath(name): UrlPath<String>,
    Json(config): Json<Value>,
) -> ApiResult<Json<Value>> {
    let Value::Object(map) = &config else {
        return Err(ApiError::new(
            StatusCode::BAD_REQUEST,
            "the config must be an object",
        ));
    };
    let projects = state.projects.clone();
    let map = map.clone();
    blocking(move || projects.save_config(&name, &map)).await?;
    Ok(Json(config))
}

async fn delete_project(
    State(state): State<AppState>,
    UrlPath(name): UrlPath<String>,
) -> ApiResult<StatusCode> {
    let projects = state.projects.clone();
    blocking(move || projects.delete(&name)).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// A json document of the project (such as a preset), never outside its folder.
async fn project_file(
    State(state): State<AppState>,
    UrlPath((name, path)): UrlPath<(String, String)>,
) -> ApiResult<Response> {
    let projects = state.projects.clone();
    let bytes = blocking(move || projects.document(&name, &path)).await?;
    Ok(json_document(bytes))
}
