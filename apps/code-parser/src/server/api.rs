use std::fs;
use std::path::PathBuf;
use std::sync::Arc;

use axum::extract::{Path as UrlPath, Query, Request, State};
use axum::http::{StatusCode, header};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, patch, post};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{Map, Value, json};

use super::Settings;
use super::browse::{self, Listing, Place};
use super::catalog::{self, CatalogEntry, CatalogError};
use super::jobs::{Job, Jobs, ParseRequest, StartError};
use super::live::{Live, LiveError, LiveProject};
use super::refresh::Refresher;
use super::ws;
use super::yaml_store::{
    FILTER_SEEDS, LAYOUT_SEEDS, PROFILE_SEEDS, YamlError, YamlStore, YamlSummary,
};
use crate::audit::{AuditOptions, Notion, TextOptions, audit, catalogue, text_report};
use crate::graph::CodeGraph;
use crate::incremental::{
    Change, CstNode, Diagnostic, FileInfo, NodeSource, TextEdit, WorkspaceError,
};

pub(super) struct Shared {
    pub(super) live: Live,
    data_dir: PathBuf,
    repo_root: PathBuf,
    jobs: Jobs,
    refresher: Refresher,
}

pub(super) type AppState = Arc<Shared>;

/// An error answered as `{"detail": message}`.
#[derive(Debug)]
struct ApiError(StatusCode, String);

impl ApiError {
    fn new(status: StatusCode, message: impl Into<String>) -> Self {
        Self(status, message.into())
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        (self.0, Json(json!({ "detail": self.1 }))).into_response()
    }
}

impl From<CatalogError> for ApiError {
    fn from(error: CatalogError) -> Self {
        let status = match error {
            CatalogError::InvalidName(_) => StatusCode::BAD_REQUEST,
            CatalogError::NotFound(_) => StatusCode::NOT_FOUND,
        };
        Self::new(status, error.to_string())
    }
}

impl From<StartError> for ApiError {
    fn from(error: StartError) -> Self {
        match error {
            StartError::Invalid(message) => Self::new(StatusCode::BAD_REQUEST, message),
            StartError::Busy => Self::new(StatusCode::CONFLICT, "an analysis is already running"),
        }
    }
}

type ApiResult<T> = Result<T, ApiError>;

pub fn router(settings: Settings) -> Router {
    let layouts = YamlStore::open(&settings.layouts_dir, LAYOUT_SEEDS)
        .expect("the layouts folder cannot be created");
    let filters = YamlStore::open(&settings.filters_dir, FILTER_SEEDS)
        .expect("the filters folder cannot be created");
    let profiles = YamlStore::open(&settings.profiles_dir, PROFILE_SEEDS)
        .expect("the display profiles folder cannot be created");
    let live = Live::new(settings.data_dir.clone());
    let refresher = Refresher::new(settings.data_dir.clone(), live.clone());
    let state = Arc::new(Shared {
        jobs: Jobs::new(
            settings.data_dir.clone(),
            settings.repo_root.clone(),
            live.clone(),
        ),
        live,
        refresher,
        data_dir: settings.data_dir,
        repo_root: settings.repo_root,
    });
    Router::new()
        .route("/", get(index))
        .route("/api/health", get(health))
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
        .route("/api/ws", get(ws::handler))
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
        .route("/api/browse", get(browse_folder))
        .route("/api/places", get(places))
        .route("/api/parse", post(parse))
        .route("/api/jobs", get(list_jobs))
        .route("/api/jobs/{id}", get(get_job))
        .route("/api/projects/{name}/files/{*path}", get(project_file))
        .with_state(state)
        .nest_service("/api/layouts", yaml_routes(layouts))
        .nest_service("/api/filters", yaml_routes(filters))
        .nest_service("/api/styles", yaml_routes(profiles))
        .layer(middleware::from_fn(local_hosts_only))
}

/// Only local clients: a page served under another name (DNS rebinding) is refused.
async fn local_hosts_only(request: Request, next: Next) -> Response {
    let host = request
        .headers()
        .get(header::HOST)
        .and_then(|value| value.to_str().ok())
        .unwrap_or_default()
        .to_owned();
    if is_local_host(&host) {
        next.run(request).await
    } else {
        ApiError::new(StatusCode::BAD_REQUEST, format!("forbidden host {host:?}")).into_response()
    }
}

pub(super) fn is_local_host(host: &str) -> bool {
    let name = if host.starts_with('[') {
        host.split_inclusive(']').next().unwrap_or_default()
    } else {
        host.split(':').next().unwrap_or_default()
    };
    matches!(name, "localhost" | "127.0.0.1" | "[::1]")
}

async fn blocking<T: Send + 'static>(work: impl FnOnce() -> T + Send + 'static) -> T {
    tokio::task::spawn_blocking(work)
        .await
        .expect("blocking task panicked")
}

fn json_document(bytes: Vec<u8>) -> Response {
    (
        [
            (header::CONTENT_TYPE, "application/json"),
            (header::CACHE_CONTROL, "no-store"),
        ],
        bytes,
    )
        .into_response()
}

async fn read_document(path: PathBuf) -> ApiResult<Response> {
    blocking(move || fs::read(path))
        .await
        .map(json_document)
        .map_err(|_| ApiError::new(StatusCode::NOT_FOUND, "not found"))
}

async fn project(state: &AppState, name: String) -> ApiResult<(PathBuf, CatalogEntry)> {
    let data_dir = state.data_dir.clone();
    Ok(blocking(move || catalog::get_project(&data_dir, &name)).await?)
}

async fn index() -> Json<Value> {
    Json(json!({
        "name": "code-parser server",
        "version": env!("CARGO_PKG_VERSION"),
        "endpoints": [
            "GET /api/projects",
            "GET /api/projects/{name}",
            "GET /api/projects/{name}/graph",
            "GET /api/projects/{name}/problems?notion=data-oriented|hierarchy|usage (a problem-report/1)",
            "GET /api/projects/{name}/report?top=&perRule=&external= (the problems of every notion as plain text, to paste in a prompt)",
            "GET /api/audit/rules",
            "GET|PUT /api/projects/{name}/config",
            "DELETE /api/projects/{name}",
            "GET /api/ws (WebSocket: subscribe, snapshot, delta, edit)",
            "GET /api/live/{name}/files",
            "GET /api/live/{name}/graph",
            "GET /api/live/{name}/source/{path}",
            "GET /api/live/{name}/cst/{path}?depth=",
            "PATCH|PUT|POST /api/live/{name}/files/{path}",
            "GET|PUT /api/live/{name}/node?id=",
            "POST /api/live/{name}/check",
            "GET /api/layouts, /api/filters, /api/styles",
            "GET|PUT|DELETE /api/layouts/{id}, /api/filters/{id}, /api/styles/{id}",
            "GET|PUT /api/layouts/{id}/yaml, /api/filters/{id}/yaml, /api/styles/{id}/yaml",
            "GET /api/browse?path=",
            "GET /api/places",
            "POST /api/parse",
            "GET /api/jobs",
            "GET /api/jobs/{id}",
            "GET /api/projects/{name}/files/{path}",
            "GET /api/health",
        ],
    }))
}

async fn health() -> Json<Value> {
    Json(json!({ "ok": true }))
}

/// The catalogue. A project made by an older parser is parsed again in the background, and listed as refreshing.
async fn list_projects(State(state): State<AppState>) -> Json<Vec<CatalogEntry>> {
    let data_dir = state.data_dir.clone();
    let refresher = state.refresher.clone();
    Json(
        blocking(move || {
            refresher.refresh_stale_in_background();
            let mut entries = catalog::list_projects(&data_dir);
            for entry in &mut entries {
                entry.refreshing = refresher.is_running(&entry.id);
            }
            entries
        })
        .await,
    )
}

async fn get_project(
    State(state): State<AppState>,
    UrlPath(name): UrlPath<String>,
) -> ApiResult<Json<CatalogEntry>> {
    Ok(Json(project(&state, name).await?.1))
}

async fn get_graph(
    State(state): State<AppState>,
    UrlPath(name): UrlPath<String>,
) -> ApiResult<Response> {
    let id = name.clone();
    let (directory, _) = project(&state, name).await?;
    // never serve a graph in an old format: wait for the parse if it is needed
    let refresher = state.refresher.clone();
    let wanted = id.clone();
    if let Err(error) = blocking(move || refresher.ensure_fresh(&wanted)).await {
        eprintln!("could not parse {id} again: {error:#}");
    }
    read_document(catalog::graph_file(&directory)).await
}

#[derive(Debug, Deserialize)]
struct ProblemQuery {
    /// `data-oriented` (default), `hierarchy` or `usage`.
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
    let id = name.clone();
    let (directory, _) = project(&state, name).await?;
    // the graph must be in the current format, as for the graph itself
    let refresher = state.refresher.clone();
    if let Err(error) = blocking(move || refresher.ensure_fresh(&id)).await {
        eprintln!("could not parse the project again: {error:#}");
    }
    let path = catalog::graph_file(&directory);
    let report = blocking(move || -> Result<Vec<u8>, String> {
        let bytes = fs::read(path).map_err(|error| error.to_string())?;
        let graph: CodeGraph = serde_json::from_slice(&bytes).map_err(|error| error.to_string())?;
        let report = audit(
            &graph,
            notion,
            AuditOptions {
                external: query.external,
            },
        );
        serde_json::to_vec(&report).map_err(|error| error.to_string())
    })
    .await
    .map_err(|message| ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, message))?;
    Ok(json_document(report))
}

#[derive(Debug, Deserialize)]
struct ReportQuery {
    /// Subjects and files in the rankings.
    top: Option<usize>,
    /// Findings listed under each rule.
    #[serde(rename = "perRule")]
    per_rule: Option<usize>,
    /// Audit the nodes of libraries too.
    #[serde(default)]
    external: bool,
}

/// The audits of every notion of a project written as one plain text, to be pasted into a prompt.
async fn get_report(
    State(state): State<AppState>,
    UrlPath(name): UrlPath<String>,
    Query(query): Query<ReportQuery>,
) -> ApiResult<Response> {
    let defaults = TextOptions::default();
    let options = TextOptions {
        top: query.top.unwrap_or(defaults.top).clamp(1, 500),
        per_rule: query.per_rule.unwrap_or(defaults.per_rule).clamp(1, 100),
    };
    let id = name.clone();
    let (directory, _) = project(&state, name).await?;
    let refresher = state.refresher.clone();
    if let Err(error) = blocking(move || refresher.ensure_fresh(&id)).await {
        eprintln!("could not parse the project again: {error:#}");
    }
    let path = catalog::graph_file(&directory);
    let text = blocking(move || -> Result<String, String> {
        let bytes = fs::read(path).map_err(|error| error.to_string())?;
        let graph: CodeGraph = serde_json::from_slice(&bytes).map_err(|error| error.to_string())?;
        let reports: Vec<_> = Notion::ALL
            .into_iter()
            .map(|notion| {
                audit(
                    &graph,
                    notion,
                    AuditOptions {
                        external: query.external,
                    },
                )
            })
            .collect();
        Ok(text_report(&graph, &reports, options))
    })
    .await
    .map_err(|message| ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, message))?;
    Ok((
        [
            (header::CONTENT_TYPE, "text/plain; charset=utf-8"),
            (header::CACHE_CONTROL, "no-store"),
        ],
        text,
    )
        .into_response())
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
    let (directory, _) = project(&state, name).await?;
    Ok(Json(
        blocking(move || catalog::read_config(&directory)).await,
    ))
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
    let (directory, _) = project(&state, name).await?;
    let map = map.clone();
    blocking(move || catalog::write_config(&directory, &map))
        .await
        .map_err(|error| ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, error.to_string()))?;
    Ok(Json(config))
}

async fn delete_project(
    State(state): State<AppState>,
    UrlPath(name): UrlPath<String>,
) -> ApiResult<StatusCode> {
    state.live.close(&name);
    let data_dir = state.data_dir.clone();
    blocking(move || catalog::delete_project(&data_dir, &name)).await?;
    Ok(StatusCode::NO_CONTENT)
}

impl From<LiveError> for ApiError {
    fn from(error: LiveError) -> Self {
        let status = match &error {
            LiveError::Catalog(CatalogError::InvalidName(_)) => StatusCode::BAD_REQUEST,
            LiveError::Catalog(CatalogError::NotFound(_)) | LiveError::NoSource(_) => {
                StatusCode::NOT_FOUND
            }
            LiveError::Workspace(problem) => return Self::from(problem),
            LiveError::Watch(_) => StatusCode::INTERNAL_SERVER_ERROR,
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
            WorkspaceError::Conflict(_) => StatusCode::CONFLICT,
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

impl From<YamlError> for ApiError {
    fn from(error: YamlError) -> Self {
        let status = match error {
            YamlError::InvalidName(_) | YamlError::Invalid(_) => StatusCode::BAD_REQUEST,
            YamlError::NotFound(_) => StatusCode::NOT_FOUND,
            YamlError::Io(_) => StatusCode::INTERNAL_SERVER_ERROR,
        };
        Self::new(status, error.to_string())
    }
}

/// The routes of one catalogue of yaml files, mounted under its own prefix.
fn yaml_routes(store: YamlStore) -> Router {
    Router::new()
        .route("/", get(list_entries))
        .route("/{id}", get(get_entry).put(put_entry).delete(delete_entry))
        .route("/{id}/yaml", get(get_entry_yaml).put(put_entry_yaml))
        .with_state(store)
}

async fn list_entries(State(store): State<YamlStore>) -> Json<Vec<YamlSummary>> {
    Json(blocking(move || store.list()).await)
}

/// An entry as a json document.
async fn get_entry(
    State(store): State<YamlStore>,
    UrlPath(id): UrlPath<String>,
) -> ApiResult<Json<Value>> {
    Ok(Json(blocking(move || store.read(&id)).await?))
}

/// Saves an entry given as a json document.
async fn put_entry(
    State(store): State<YamlStore>,
    UrlPath(id): UrlPath<String>,
    Json(document): Json<Value>,
) -> ApiResult<Json<Value>> {
    blocking(move || store.write(&id, &document).map(|()| document))
        .await
        .map(Json)
        .map_err(ApiError::from)
}

async fn delete_entry(
    State(store): State<YamlStore>,
    UrlPath(id): UrlPath<String>,
) -> ApiResult<StatusCode> {
    blocking(move || store.delete(&id)).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// The yaml file of an entry, as written.
async fn get_entry_yaml(
    State(store): State<YamlStore>,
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
    State(store): State<YamlStore>,
    UrlPath(id): UrlPath<String>,
    text: String,
) -> ApiResult<StatusCode> {
    blocking(move || store.write_text(&id, &text)).await?;
    Ok(StatusCode::NO_CONTENT)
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
        None => browse::start(&state.repo_root),
    };
    if !path.is_absolute() {
        return Err(ApiError::new(
            StatusCode::BAD_REQUEST,
            "the path must be absolute",
        ));
    }
    let listing = blocking(move || browse::list(&path))
        .await
        .map_err(|error| ApiError::new(StatusCode::NOT_FOUND, error.to_string()))?;
    Ok(Json(listing))
}

async fn places(State(state): State<AppState>) -> Json<Vec<Place>> {
    let repo_root = state.repo_root.clone();
    Json(blocking(move || browse::places(&repo_root)).await)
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

/// A json document of the project (such as a preset), never outside its folder.
async fn project_file(
    State(state): State<AppState>,
    UrlPath((name, path)): UrlPath<(String, String)>,
) -> ApiResult<Response> {
    let directory = catalog::project_directory(&state.data_dir, &name)?;
    let file = blocking(move || catalog::json_file_within(&directory, &path)).await;
    match file {
        Some(file) => read_document(file).await,
        None => Err(ApiError::new(StatusCode::NOT_FOUND, "not found")),
    }
}

#[cfg(test)]
mod tests {
    use axum::body::Body;
    use axum::http::Method;
    use http_body_util::BodyExt;
    use std::time::Duration;
    use tower::ServiceExt;

    use super::*;

    struct Workspace {
        _directory: tempfile::TempDir,
        root: PathBuf,
        app: Router,
    }

    fn workspace() -> Workspace {
        let directory = tempfile::tempdir().unwrap();
        let root = directory.path().to_path_buf();
        fs::create_dir_all(root.join("projects")).unwrap();
        let app = router(Settings {
            data_dir: root.join("projects"),
            layouts_dir: root.join("layouts"),
            filters_dir: root.join("filters"),
            profiles_dir: root.join("styles"),
            repo_root: root.clone(),
        });
        Workspace {
            _directory: directory,
            root,
            app,
        }
    }

    async fn call(
        app: &Router,
        method: Method,
        uri: &str,
        body: Option<Value>,
    ) -> (StatusCode, Value) {
        let mut builder = axum::http::Request::builder()
            .method(method)
            .uri(uri)
            .header(header::HOST, "localhost:4201");
        let payload = match body {
            Some(body) => {
                builder = builder.header(header::CONTENT_TYPE, "application/json");
                Body::from(body.to_string())
            }
            None => Body::empty(),
        };
        let response = app
            .clone()
            .oneshot(builder.body(payload).unwrap())
            .await
            .unwrap();
        let status = response.status();
        let bytes = response.into_body().collect().await.unwrap().to_bytes();
        (
            status,
            serde_json::from_slice(&bytes).unwrap_or(Value::Null),
        )
    }

    fn write_graph(root: &std::path::Path, name: &str) {
        let directory = root.join("projects").join(name);
        fs::create_dir_all(&directory).unwrap();
        let graph = json!({
            "schema": catalog::GRAPH_SCHEMA,
            "meta": { "name": name, "languages": ["python"] },
            "nodes": [{ "id": "a" }, { "id": "b" }],
            "edges": [{ "source": "a", "target": "b", "kind": "calls" }],
        });
        fs::write(directory.join("graph.json"), graph.to_string()).unwrap();
    }

    #[tokio::test]
    async fn writes_the_report_as_plain_text() {
        let space = workspace();
        let directory = space.root.join("projects/demo");
        fs::create_dir_all(&directory).unwrap();
        let node = |id: &str| json!({ "id": id, "kind": "function", "name": id });
        let mut nodes: Vec<Value> = (0..12).map(|index| node(&format!("u{index}"))).collect();
        nodes.push(node("hub"));
        let edges: Vec<Value> = (0..12).map(|index| json!({ "source": format!("u{index}"), "target": "hub", "kind": "calls", "count": 30 })).collect();
        let graph = json!({
            "schema": catalog::GRAPH_SCHEMA,
            "meta": { "name": "demo", "languages": ["python"], "root": ".", "generator": { "name": "t", "version": "0" }, "generatedAt": "" },
            "nodes": nodes,
            "edges": edges,
        });
        fs::write(directory.join("graph.json"), graph.to_string()).unwrap();

        let response = space
            .app
            .clone()
            .oneshot(
                axum::http::Request::builder()
                    .uri("/api/projects/demo/report?top=5&perRule=2")
                    .header(header::HOST, "localhost:4201")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();

        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(
            response.headers()[header::CONTENT_TYPE],
            "text/plain; charset=utf-8"
        );
        let bytes = response.into_body().collect().await.unwrap().to_bytes();
        let text = String::from_utf8(bytes.to_vec()).unwrap();
        assert!(
            text.starts_with("DESIGN PROBLEMS REPORT\nproject: demo\n"),
            "{text}"
        );
        assert!(text.contains("\nSEVERITY\n"));

        let (status, _) = call(
            &space.app,
            Method::GET,
            "/api/projects/missing/report",
            None,
        )
        .await;
        assert_eq!(status, StatusCode::NOT_FOUND);
    }

    #[tokio::test]
    async fn lists_the_catalogue() {
        let space = workspace();
        write_graph(&space.root, "demo");

        let (status, projects) = call(&space.app, Method::GET, "/api/projects", None).await;

        assert_eq!(status, StatusCode::OK);
        assert_eq!(projects[0]["id"], "demo");
        assert_eq!(projects[0]["nodes"], 2);
    }

    #[tokio::test]
    async fn returns_graph_and_config() {
        let space = workspace();
        write_graph(&space.root, "demo");

        let (_, graph) = call(&space.app, Method::GET, "/api/projects/demo/graph", None).await;
        let (_, empty) = call(&space.app, Method::GET, "/api/projects/demo/config", None).await;
        let put = call(
            &space.app,
            Method::PUT,
            "/api/projects/demo/config",
            Some(json!({ "title": "Demo" })),
        )
        .await;
        let (_, config) = call(&space.app, Method::GET, "/api/projects/demo/config", None).await;
        let bad = call(
            &space.app,
            Method::PUT,
            "/api/projects/demo/config",
            Some(json!([1])),
        )
        .await;

        assert_eq!(graph["schema"], catalog::GRAPH_SCHEMA);
        assert_eq!(empty, json!({}));
        assert_eq!(put.0, StatusCode::OK);
        assert_eq!(config["title"], "Demo");
        assert_eq!(bad.0, StatusCode::BAD_REQUEST);
    }

    #[tokio::test]
    async fn deletes_a_project() {
        let space = workspace();
        write_graph(&space.root, "demo");

        let (deleted, _) = call(&space.app, Method::DELETE, "/api/projects/demo", None).await;
        let (after, body) = call(&space.app, Method::GET, "/api/projects/demo", None).await;

        assert_eq!(deleted, StatusCode::NO_CONTENT);
        assert_eq!(after, StatusCode::NOT_FOUND);
        assert!(body["detail"].as_str().unwrap().contains("demo"));
    }

    #[tokio::test]
    async fn project_files_stay_inside_the_project() {
        let space = workspace();
        write_graph(&space.root, "demo");
        fs::write(space.root.join("projects/secret.json"), "{}").unwrap();

        let ok = call(
            &space.app,
            Method::GET,
            "/api/projects/demo/files/graph.json",
            None,
        )
        .await;
        let escape = call(
            &space.app,
            Method::GET,
            "/api/projects/demo/files/..%2Fsecret.json",
            None,
        )
        .await;
        let invalid = call(
            &space.app,
            Method::GET,
            "/api/projects/..x/files/graph.json",
            None,
        )
        .await;

        assert_eq!(ok.0, StatusCode::OK);
        assert_eq!(escape.0, StatusCode::NOT_FOUND);
        assert_eq!(invalid.0, StatusCode::BAD_REQUEST);
    }

    #[tokio::test]
    async fn lists_saves_and_deletes_layouts() {
        let space = workspace();

        let (status, listed) = call(&space.app, Method::GET, "/api/layouts", None).await;
        let (_, seeded) = call(&space.app, Method::GET, "/api/layouts/data-oriented", None).await;
        let saved = call(
            &space.app,
            Method::PUT,
            "/api/layouts/mine",
            Some(json!({ "name": "Mine", "physics": { "layout": "radial" } })),
        )
        .await;
        let (_, reread) = call(&space.app, Method::GET, "/api/layouts/mine", None).await;
        let bad = call(
            &space.app,
            Method::PUT,
            "/api/layouts/bad",
            Some(json!({ "description": "no name" })),
        )
        .await;
        let invalid = call(&space.app, Method::GET, "/api/layouts/..x", None).await;
        let deleted = call(&space.app, Method::DELETE, "/api/layouts/mine", None).await;
        let gone = call(&space.app, Method::GET, "/api/layouts/mine", None).await;

        assert_eq!(status, StatusCode::OK);
        assert!(
            listed
                .as_array()
                .unwrap()
                .iter()
                .any(|layout| layout["id"] == "data-oriented")
        );
        assert_eq!(seeded["name"], "Data oriented");
        assert_eq!(saved.0, StatusCode::OK);
        assert_eq!(reread["physics"]["layout"], "radial");
        assert_eq!(bad.0, StatusCode::BAD_REQUEST);
        assert_eq!(invalid.0, StatusCode::BAD_REQUEST);
        assert_eq!(deleted.0, StatusCode::NO_CONTENT);
        assert_eq!(gone.0, StatusCode::NOT_FOUND);
    }

    #[tokio::test]
    async fn serves_the_shipped_filters() {
        let space = workspace();

        let (status, filter) = call(&space.app, Method::GET, "/api/filters/hierarchy", None).await;

        assert_eq!(status, StatusCode::OK);
        assert_eq!(filter["hierarchyLinks"], true);
    }

    #[tokio::test]
    async fn serves_the_shipped_styles() {
        let space = workspace();

        let (status, listed) = call(&space.app, Method::GET, "/api/styles", None).await;
        let (_, profile) = call(&space.app, Method::GET, "/api/styles/data-oriented", None).await;

        assert_eq!(status, StatusCode::OK);
        assert!(
            listed
                .as_array()
                .unwrap()
                .iter()
                .any(|entry| entry["id"] == "data-oriented")
        );
        assert_eq!(profile["visual"]["types"]["merge"]["data"], true);
    }

    #[tokio::test]
    async fn edits_the_yaml_text_of_a_layout() {
        let space = workspace();
        let put = |text: &'static str| {
            let request = axum::http::Request::builder()
                .method(Method::PUT)
                .uri("/api/layouts/noted/yaml")
                .header(header::HOST, "localhost:4201")
                .header(header::CONTENT_TYPE, "text/plain")
                .body(Body::from(text))
                .unwrap();
            space.app.clone().oneshot(request)
        };

        let saved = put("# why\nname: Noted\n").await.unwrap();
        let broken = put("name: [unclosed").await.unwrap();
        let request = axum::http::Request::builder()
            .uri("/api/layouts/noted/yaml")
            .header(header::HOST, "localhost:4201")
            .body(Body::empty())
            .unwrap();
        let text = space
            .app
            .clone()
            .oneshot(request)
            .await
            .unwrap()
            .into_body()
            .collect()
            .await
            .unwrap()
            .to_bytes();

        assert_eq!(saved.status(), StatusCode::NO_CONTENT);
        assert_eq!(broken.status(), StatusCode::BAD_REQUEST);
        assert_eq!(&text[..], b"# why\nname: Noted\n");
    }

    #[tokio::test]
    async fn browses_folders() {
        let space = workspace();

        let (status, listing) = call(&space.app, Method::GET, "/api/browse", None).await;
        let relative = call(&space.app, Method::GET, "/api/browse?path=sources", None).await;
        let (_, places) = call(&space.app, Method::GET, "/api/places", None).await;

        assert_eq!(status, StatusCode::OK);
        assert!(listing["folders"].is_array());
        assert_eq!(relative.0, StatusCode::BAD_REQUEST);
        assert_eq!(places[0]["name"], "Repository");
    }

    #[tokio::test]
    async fn refuses_foreign_hosts() {
        let space = workspace();
        let request = axum::http::Request::builder()
            .uri("/api/health")
            .header(header::HOST, "evil.example")
            .body(Body::empty())
            .unwrap();

        let response = space.app.clone().oneshot(request).await.unwrap();

        assert_eq!(response.status(), StatusCode::BAD_REQUEST);
        assert!(is_local_host("localhost:4201"));
        assert!(is_local_host("[::1]:4201"));
        assert!(!is_local_host("localhost.evil.example"));
    }

    #[tokio::test]
    async fn parses_a_folder_then_serves_it() {
        let space = workspace();
        let sources = space.root.join("sources");
        fs::create_dir(&sources).unwrap();
        fs::write(sources.join("app.py"), "def run():\n    return 1\n").unwrap();

        let (status, started) = call(
            &space.app,
            Method::POST,
            "/api/parse",
            Some(json!({ "root": "sources", "langs": ["python"] })),
        )
        .await;
        assert_eq!(status, StatusCode::ACCEPTED);
        assert_eq!(started["name"], "sources");

        let uri = format!("/api/jobs/{}", started["id"].as_str().unwrap());
        let mut job = Value::Null;
        for _ in 0..600 {
            job = call(&space.app, Method::GET, &uri, None).await.1;
            if job["status"] != "running" {
                break;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        let (_, projects) = call(&space.app, Method::GET, "/api/projects", None).await;

        assert_eq!(job["status"], "done", "{job}");
        assert_eq!(projects[0]["id"], "sources");
    }

    async fn parse_sources(space: &Workspace) {
        let sources = space.root.join("sources");
        fs::create_dir(&sources).unwrap();
        fs::write(sources.join("app.py"), "def run():\n    return 1\n").unwrap();
        let (_, started) = call(
            &space.app,
            Method::POST,
            "/api/parse",
            Some(json!({ "root": "sources" })),
        )
        .await;
        let uri = format!("/api/jobs/{}", started["id"].as_str().unwrap());
        for _ in 0..600 {
            let job = call(&space.app, Method::GET, &uri, None).await.1;
            if job["status"] == "done" {
                return;
            }
            assert_ne!(job["status"], "failed", "{job}");
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        panic!("the job did not finish");
    }

    #[tokio::test]
    async fn serves_files_syntax_tree_and_edits_of_a_live_project() {
        let space = workspace();
        parse_sources(&space).await;

        let (_, files) = call(&space.app, Method::GET, "/api/live/sources/files", None).await;
        let (_, tree) = call(
            &space.app,
            Method::GET,
            "/api/live/sources/cst/app.py?depth=3",
            None,
        )
        .await;
        let (status, change) = call(
            &space.app,
            Method::PATCH,
            "/api/live/sources/files/app.py",
            Some(json!({ "changes": [{ "start": 0, "end": 0, "text": "# hi\n" }] })),
        )
        .await;
        let (_, graph) = call(&space.app, Method::GET, "/api/live/sources/graph", None).await;

        assert_eq!(files[0]["path"], "app.py");
        assert_eq!(tree["kind"], "module");
        assert_eq!(status, StatusCode::OK);
        assert_eq!(change["revision"], 1);
        assert_eq!(graph["revision"], 1);
        let on_disk = fs::read_to_string(space.root.join("sources/app.py")).unwrap();
        assert!(on_disk.starts_with("# hi\n"));
    }

    #[tokio::test]
    async fn edits_a_node_after_checking_it() {
        let space = workspace();
        parse_sources(&space).await;
        let (_, node) = call(
            &space.app,
            Method::GET,
            "/api/live/sources/node?id=app::run",
            None,
        )
        .await;
        let original = node["text"].as_str().unwrap().to_owned();
        assert_eq!(node["path"], "app.py");

        let broken = call(
            &space.app,
            Method::POST,
            "/api/live/sources/check",
            Some(json!({ "path": "app.py", "changes": [{ "start": node["start"], "end": node["end"], "text": "def run(:\n" }] })),
        )
        .await;
        let applied = call(
            &space.app,
            Method::PUT,
            "/api/live/sources/node?id=app::run",
            Some(json!({ "original": original, "text": "def run():\n    return 2\n" })),
        )
        .await;
        let stale = call(
            &space.app,
            Method::PUT,
            "/api/live/sources/node?id=app::run",
            Some(json!({ "original": original, "text": "pass\n" })),
        )
        .await;
        let folder = call(
            &space.app,
            Method::GET,
            "/api/live/sources/node?id=nothing",
            None,
        )
        .await;

        assert_eq!(broken.0, StatusCode::OK);
        assert!(!broken.1.as_array().unwrap().is_empty());
        assert_eq!(applied.0, StatusCode::OK);
        assert_eq!(applied.1["node"]["text"], "def run():\n    return 2\n");
        assert_eq!(stale.0, StatusCode::CONFLICT);
        assert_eq!(folder.0, StatusCode::NOT_FOUND);
        let on_disk = fs::read_to_string(space.root.join("sources/app.py")).unwrap();
        assert_eq!(on_disk, "def run():\n    return 2\n");
    }

    #[tokio::test]
    async fn refuses_bad_edits_and_creates_files() {
        let space = workspace();
        parse_sources(&space).await;
        let outside = json!({ "changes": [{ "start": 0, "end": 999, "text": "" }] });

        let bad = call(
            &space.app,
            Method::PATCH,
            "/api/live/sources/files/app.py",
            Some(outside),
        )
        .await;
        let unknown = call(
            &space.app,
            Method::GET,
            "/api/live/sources/cst/nope.py",
            None,
        )
        .await;
        let missing = call(&space.app, Method::GET, "/api/live/nothing/files", None).await;
        let created = call(
            &space.app,
            Method::POST,
            "/api/live/sources/files/lib.py",
            Some(json!({ "text": "X = 1\n" })),
        )
        .await;

        assert_eq!(bad.0, StatusCode::BAD_REQUEST);
        assert_eq!(unknown.0, StatusCode::NOT_FOUND);
        assert_eq!(missing.0, StatusCode::NOT_FOUND);
        assert_eq!(created.0, StatusCode::CREATED);
        assert!(space.root.join("sources/lib.py").is_file());
    }

    #[tokio::test]
    async fn rejects_a_bad_parse_request() {
        let space = workspace();

        let (status, body) = call(
            &space.app,
            Method::POST,
            "/api/parse",
            Some(json!({ "root": "nowhere" })),
        )
        .await;

        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert!(body["detail"].as_str().unwrap().contains("is not a folder"));
        assert_eq!(
            call(&space.app, Method::GET, "/api/jobs/999", None).await.0,
            StatusCode::NOT_FOUND
        );
    }
}
