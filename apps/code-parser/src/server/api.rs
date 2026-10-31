use std::fs;
use std::path::PathBuf;
use std::sync::Arc;

use axum::extract::{Path as UrlPath, Query, Request, State};
use axum::http::{StatusCode, header};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{Map, Value, json};

use super::Settings;
use super::browse::{self, Listing, Place};
use super::catalog::{self, CatalogEntry, CatalogError, Format};
use super::jobs::{Job, Jobs, ParseRequest, StartError};

struct Shared {
    data_dir: PathBuf,
    repo_root: PathBuf,
    jobs: Jobs,
}

type AppState = Arc<Shared>;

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
    let state = Arc::new(Shared {
        jobs: Jobs::new(settings.data_dir.clone(), settings.repo_root.clone()),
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
        .route(
            "/api/projects/{name}/config",
            get(get_config).put(put_config),
        )
        .route("/api/browse", get(browse_folder))
        .route("/api/places", get(places))
        .route("/api/parse", axum::routing::post(parse))
        .route("/api/jobs", get(list_jobs))
        .route("/api/jobs/{id}", get(get_job))
        .route("/api/projects/{name}/files/{*path}", get(project_file))
        .layer(middleware::from_fn(local_hosts_only))
        .with_state(state)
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

fn is_local_host(host: &str) -> bool {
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
            "GET|PUT /api/projects/{name}/config",
            "DELETE /api/projects/{name}",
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

async fn list_projects(State(state): State<AppState>) -> Json<Vec<CatalogEntry>> {
    let data_dir = state.data_dir.clone();
    Json(blocking(move || catalog::list_projects(&data_dir)).await)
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
    let (directory, entry) = project(&state, name.clone()).await?;
    if entry.format != Format::Graph {
        let message = format!("{name:?} has no {} document", catalog::GRAPH_SCHEMA);
        return Err(ApiError::new(StatusCode::NOT_FOUND, message));
    }
    read_document(catalog::graph_file(&directory)).await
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
    let data_dir = state.data_dir.clone();
    blocking(move || catalog::delete_project(&data_dir, &name)).await?;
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

/// A json document of the project (presets, legacy relation and features...), never outside its folder.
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
