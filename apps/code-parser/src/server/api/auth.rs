//! Signing in over HTTP, and telling who calls: every other route runs in the space of its caller.

use axum::extract::{Query, Request, State};
use axum::http::{HeaderMap, HeaderValue, Method, StatusCode, header};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{Value, json};

use super::error::{ApiError, ApiResult};
use super::{AppState, blocking, require};
use crate::server::model::Principal;
use crate::server::service::SESSION_LIFE;

const SESSION_COOKIE: &str = "ca_session";
/// Ties a sign-in to the browser that started it: an answer meant for another one is refused.
const SIGN_IN_COOKIE: &str = "ca_signin";

pub(super) fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/auth/me", get(me))
        .route("/api/auth/login", get(login))
        .route("/api/auth/setup", post(set_up))
        .route("/api/auth/password", post(password))
        .route("/api/auth/callback", get(callback))
        .route("/api/auth/guest", post(guest))
        .route("/api/auth/logout", post(logout))
}

/// Puts the space of the caller on the request; without a session, only the way in is open.
pub(super) async fn authenticate(
    State(state): State<AppState>,
    mut request: Request,
    next: Next,
) -> Response {
    let path = request.uri().path();
    if path == "/" || path == "/api/health" || path.starts_with("/api/auth/") {
        return next.run(request).await;
    }
    let session = cookie(request.headers(), SESSION_COOKIE);
    let Some(caller) = state.access.principal(session.as_deref()) else {
        return ApiError::new(StatusCode::UNAUTHORIZED, "sign in first").into_response();
    };
    let spaces = state.clone();
    let id = caller.space.clone();
    let space = match blocking(move || spaces.spaces.get(&id)).await {
        Ok(space) => space,
        Err(error) => return ApiError::from(error).into_response(),
    };
    request.extensions_mut().insert(space);
    request.extensions_mut().insert(caller);
    next.run(request).await
}

/// Reading is open to all; changing what a space is made of takes the right to.
pub(super) async fn settings_to_change(request: Request, next: Next) -> Response {
    let reads = matches!(*request.method(), Method::GET | Method::HEAD);
    let allowed = reads
        || request
            .extensions()
            .get::<Principal>()
            .is_some_and(|caller| caller.rights().settings);
    match require(allowed, "change the settings of this space") {
        Ok(()) => next.run(request).await,
        Err(error) => error.into_response(),
    }
}

/// How one gets in, and who the caller is.
async fn me(State(state): State<AppState>, headers: HeaderMap) -> ApiResult<Json<Value>> {
    let caller = state
        .access
        .principal(cookie(&headers, SESSION_COOKIE).as_deref());
    let access = state.clone();
    let entry = blocking(move || access.access.entry()).await?;
    Ok(Json(json!({
        "guarded": state.access.guarded(),
        "guests": state.access.guests(),
        "password": entry.password,
        "setup": entry.setup,
        "setupCode": entry.setup_code,
        "rights": caller.as_ref().map(Principal::rights),
        "user": caller,
    })))
}

#[derive(Deserialize)]
struct Credentials {
    name: String,
    password: String,
    /// The setup code of the server log, to create the first administrator of an exposed server.
    #[serde(default)]
    code: String,
}

async fn set_up(
    State(state): State<AppState>,
    Json(given): Json<Credentials>,
) -> ApiResult<Response> {
    let access = state.clone();
    let session = blocking(move || {
        access
            .access
            .set_up(&given.name, &given.password, &given.code)
    })
    .await?;
    Ok(signed_in(&state, &session))
}

async fn password(
    State(state): State<AppState>,
    Json(given): Json<Credentials>,
) -> ApiResult<Response> {
    let access = state.clone();
    let session = blocking(move || access.access.sign_in(&given.name, &given.password)).await?;
    Ok(signed_in(&state, &session))
}

fn signed_in(state: &AppState, session: &str) -> Response {
    (
        StatusCode::NO_CONTENT,
        [(header::SET_COOKIE, session_cookie(state, session))],
    )
        .into_response()
}

async fn login(State(state): State<AppState>) -> ApiResult<Response> {
    let access = state.clone();
    let sign_in = blocking(move || access.access.begin()).await?;
    let kept = set_cookie(&state, SIGN_IN_COOKIE, &sign_in.state, "/api/auth", 600);
    Ok(redirect(&sign_in.url, [kept]))
}

#[derive(Debug, Deserialize)]
struct Answer {
    code: Option<String>,
    state: Option<String>,
    error: Option<String>,
}

/// Where the identity provider sends the person back.
async fn callback(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(answer): Query<Answer>,
) -> Response {
    let started = cookie(&headers, SIGN_IN_COOKIE);
    let home = state.public_url.clone().unwrap_or_default();
    let forget = set_cookie(&state, SIGN_IN_COOKIE, "", "/api/auth", 0);
    let outcome = match (answer.code, answer.state) {
        (Some(code), Some(asked)) if started.as_deref() == Some(asked.as_str()) => {
            let access = state.clone();
            blocking(move || access.access.complete(&asked, &code))
                .await
                .map_err(|error| error.to_string())
        }
        _ => Err(answer
            .error
            .unwrap_or_else(|| "the sign-in did not start in this browser".to_owned())),
    };
    match outcome {
        Ok(session) => redirect(
            &format!("{home}/"),
            [session_cookie(&state, &session), forget],
        ),
        Err(reason) => {
            tracing::warn!("sign-in failed: {reason}");
            redirect(&format!("{home}/?signin=failed"), [forget])
        }
    }
}

async fn guest(State(state): State<AppState>) -> ApiResult<Response> {
    let session = state.access.enter_as_guest()?;
    Ok(signed_in(&state, &session))
}

async fn logout(State(state): State<AppState>, headers: HeaderMap) -> Response {
    if let Some(session) = cookie(&headers, SESSION_COOKIE) {
        state.access.end(&session);
    }
    (
        StatusCode::NO_CONTENT,
        [(
            header::SET_COOKIE,
            set_cookie(&state, SESSION_COOKIE, "", "/", 0),
        )],
    )
        .into_response()
}

fn session_cookie(state: &AppState, session: &str) -> HeaderValue {
    set_cookie(state, SESSION_COOKIE, session, "/", SESSION_LIFE.as_secs())
}

/// Out of reach of scripts, not sent by other sites, and over HTTPS only when the server is reached that way.
fn set_cookie(state: &AppState, name: &str, value: &str, path: &str, age: u64) -> HeaderValue {
    let secure = state
        .public_url
        .as_deref()
        .is_some_and(|url| url.starts_with("https://"));
    let secure = if secure { "; Secure" } else { "" };
    let cookie =
        format!("{name}={value}; Path={path}; Max-Age={age}; HttpOnly; SameSite=Lax{secure}");
    // names, paths and tokens are plain ASCII
    HeaderValue::from_str(&cookie).unwrap_or_else(|_| HeaderValue::from_static(""))
}

fn cookie(headers: &HeaderMap, name: &str) -> Option<String> {
    headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|value| value.to_str().ok())
        .flat_map(|value| value.split(';'))
        .filter_map(|pair| pair.trim().split_once('='))
        .find(|(found, _)| *found == name)
        .map(|(_, value)| value.to_owned())
}

fn redirect<const N: usize>(to: &str, cookies: [HeaderValue; N]) -> Response {
    let Ok(location) = HeaderValue::from_str(to) else {
        return ApiError::new(StatusCode::BAD_GATEWAY, "bad address").into_response();
    };
    let mut response = StatusCode::SEE_OTHER.into_response();
    let headers = response.headers_mut();
    headers.insert(header::LOCATION, location);
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    for cookie in cookies {
        headers.append(header::SET_COOKIE, cookie);
    }
    response
}
