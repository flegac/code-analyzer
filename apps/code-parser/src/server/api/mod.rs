//! The HTTP layer of the server: routes, status codes and JSON. It turns requests into calls on the services and
//! their answers into responses; it holds no rule of its own and never touches a store directly.

mod documents;
mod error;
mod explorer;
mod hosts;
mod live;
mod plugins;
mod projects;
mod ws;

#[cfg(test)]
mod tests;

use std::sync::Arc;

use axum::Json;
pub use axum::Router;
use axum::extract::{Request, State};
use axum::http::{HeaderValue, Method, StatusCode, header};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use serde_json::{Value, json};

use self::error::ApiError;
pub use self::hosts::HostPolicy;
use super::port::DocumentStore;
use super::service::{Explorer, Jobs, Live, Plugins, ProjectService};

/// The services the handlers call.
pub(super) struct Services {
    pub(super) projects: ProjectService,
    pub(super) live: Live,
    pub(super) jobs: Jobs,
    pub(super) explorer: Explorer,
    pub(super) plugins: Plugins,
    pub(super) hosts: HostPolicy,
}

/// The catalogues of yaml documents, each mounted under its own prefix.
pub(super) struct Catalogues {
    pub(super) layouts: Arc<dyn DocumentStore>,
    pub(super) filters: Arc<dyn DocumentStore>,
    pub(super) styles: Arc<dyn DocumentStore>,
}

type AppState = Arc<Services>;

pub(super) fn router(services: Services, catalogues: Catalogues) -> Router {
    let state = Arc::new(services);
    Router::new()
        .route("/", get(index))
        .route("/api/health", get(health))
        .route("/api/ws", get(ws::handler))
        .merge(projects::routes())
        .merge(live::routes())
        .merge(explorer::routes())
        .merge(plugins::routes())
        .with_state(Arc::clone(&state))
        .nest_service("/api/layouts", documents::routes(catalogues.layouts))
        .nest_service("/api/filters", documents::routes(catalogues.filters))
        .nest_service("/api/styles", documents::routes(catalogues.styles))
        .layer(middleware::from_fn_with_state(
            Arc::clone(&state),
            allowed_hosts_only,
        ))
        .layer(middleware::from_fn_with_state(state, allowed_origins))
}

/// A viewer served from another local port (or opened on its own) may call the API: CORS opens to the allowed pages only.
async fn allowed_origins(State(state): State<AppState>, request: Request, next: Next) -> Response {
    let origin = request
        .headers()
        .get(header::ORIGIN)
        .filter(|origin| {
            origin
                .to_str()
                .is_ok_and(|origin| state.hosts.allows_origin(origin))
        })
        .cloned();
    let Some(origin) = origin else {
        return next.run(request).await;
    };
    let mut response = if request.method() == Method::OPTIONS {
        let mut preflight = StatusCode::NO_CONTENT.into_response();
        let headers = preflight.headers_mut();
        headers.insert(
            header::ACCESS_CONTROL_ALLOW_METHODS,
            HeaderValue::from_static("GET, POST, PUT, DELETE, OPTIONS"),
        );
        headers.insert(
            header::ACCESS_CONTROL_ALLOW_HEADERS,
            HeaderValue::from_static("content-type"),
        );
        headers.insert(
            header::ACCESS_CONTROL_MAX_AGE,
            HeaderValue::from_static("600"),
        );
        preflight
    } else {
        next.run(request).await
    };
    let headers = response.headers_mut();
    headers.insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, origin);
    headers.insert(header::VARY, HeaderValue::from_static("origin"));
    response
}

/// Only the allowed names: a page served under another name (DNS rebinding) is refused.
async fn allowed_hosts_only(
    State(state): State<AppState>,
    request: Request,
    next: Next,
) -> Response {
    let host = request
        .headers()
        .get(header::HOST)
        .and_then(|value| value.to_str().ok())
        .unwrap_or_default()
        .to_owned();
    if state.hosts.allows_host(&host) {
        next.run(request).await
    } else {
        ApiError::new(StatusCode::BAD_REQUEST, format!("forbidden host {host:?}")).into_response()
    }
}

/// Runs blocking work (disk, parsing) off the async threads.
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

async fn index() -> Json<Value> {
    Json(json!({
        "name": "code-parser server",
        "version": env!("CARGO_PKG_VERSION"),
        "endpoints": [
            "GET /api/projects",
            "GET /api/projects/{name}",
            "GET /api/projects/{name}/graph",
            "GET /api/projects/{name}/problems?lens=data-oriented|structure|dead-code (a problem-report/1)",
            "GET /api/projects/{name}/report?perRule=&external= (the problems of every lens, as a problem-digest/1)",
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
            "GET|POST /api/plugins (the languages; POST a zip archive to add one)",
            "GET|PUT|DELETE /api/plugins/{id}",
            "GET /api/plugins/{id}/archive",
            "GET /api/browse?path=",
            "GET /api/places",
            "POST /api/parse (a folder, or a git repository fetched to a temporary folder)",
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
