//! The WebSocket of the viewer: snapshots and deltas of the projects it follows, and the edits it makes.
//!
//! Client → server (JSON text frames, `type` selects the message):
//! `subscribe {project}`, `unsubscribe {project}`, `open {project, path}`,
//! `edit {project, path, changes: [{start, end, text}]}` (UTF-8 byte offsets), `replace {project, path, text}`.
//!
//! Server → client: `snapshot {project, revision, graph}`, `delta {project, change}`,
//! `file {project, path, text, revision}`, `edited {project, path, revision}`, `error {project?, message}`.
//! A delta whose revision is not above the snapshot's is already contained in it and must be ignored.

use std::collections::HashSet;

use axum::extract::State;
use axum::extract::WebSocketUpgrade;
use axum::extract::ws::{Message, WebSocket};
use axum::http::{HeaderMap, StatusCode, header};
use axum::response::{IntoResponse, Response};
use serde::{Deserialize, Serialize};
use tokio::sync::broadcast::error::RecvError;

use super::{AppState, is_local_host};
use crate::graph::CodeGraph;
use crate::incremental::{Change, TextEdit};
use crate::server::service::{Live, LiveError, LiveEvent};

#[derive(Debug, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
enum ClientMessage {
    Subscribe {
        project: String,
    },
    Unsubscribe {
        project: String,
    },
    Open {
        project: String,
        path: String,
    },
    Edit {
        project: String,
        path: String,
        changes: Vec<TextEdit>,
    },
    Replace {
        project: String,
        path: String,
        text: String,
    },
}

#[derive(Debug, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
enum ServerMessage {
    Snapshot {
        project: String,
        revision: u64,
        graph: CodeGraph,
    },
    Delta {
        project: String,
        change: Change,
    },
    File {
        project: String,
        path: String,
        text: String,
        revision: u64,
    },
    Edited {
        project: String,
        path: String,
        revision: u64,
    },
    Error {
        #[serde(skip_serializing_if = "Option::is_none")]
        project: Option<String>,
        message: String,
    },
}

fn error(project: Option<&str>, message: impl ToString) -> ServerMessage {
    ServerMessage::Error {
        project: project.map(str::to_owned),
        message: message.to_string(),
    }
}

/// Upgrades the request; a page served from another site is refused, a socket has no CORS protection.
pub async fn handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    upgrade: WebSocketUpgrade,
) -> Response {
    let origin_is_local = headers
        .get(header::ORIGIN)
        .and_then(|origin| origin.to_str().ok())
        .is_none_or(|origin| is_local_host(origin.split("://").last().unwrap_or(origin)));
    if !origin_is_local {
        return (StatusCode::FORBIDDEN, "forbidden origin").into_response();
    }
    let live = state.live.clone();
    upgrade.on_upgrade(move |socket| session(live, socket))
}

async fn session(live: Live, mut socket: WebSocket) {
    let mut events = live.subscribe();
    let mut subscribed: HashSet<String> = HashSet::new();

    loop {
        tokio::select! {
            incoming = socket.recv() => match incoming {
                Some(Ok(Message::Text(text))) => {
                    for reply in handle(&live, &mut subscribed, text.as_str()).await {
                        if send(&mut socket, &reply).await.is_err() {
                            return;
                        }
                    }
                }
                Some(Ok(Message::Close(_)) | Err(_)) | None => return,
                Some(Ok(_)) => {}
            },
            heard = events.recv() => {
                let replies = match heard {
                    Ok(event) if subscribed.contains(event.project()) => match &*event {
                        LiveEvent::Delta { project, change } => vec![ServerMessage::Delta {
                            project: project.clone(),
                            change: change.clone(),
                        }],
                        LiveEvent::Reset { project } => vec![snapshot_or_error(&live, project).await],
                    },
                    Ok(_) => Vec::new(),
                    // deltas were missed: start over from fresh snapshots
                    Err(RecvError::Lagged(_)) => {
                        let mut replies = Vec::new();
                        for project in subscribed.clone() {
                            replies.push(snapshot_or_error(&live, &project).await);
                        }
                        replies
                    }
                    Err(RecvError::Closed) => return,
                };
                for reply in replies {
                    if send(&mut socket, &reply).await.is_err() {
                        return;
                    }
                }
            }
        }
    }
}

async fn send(socket: &mut WebSocket, message: &ServerMessage) -> Result<(), ()> {
    let text = serde_json::to_string(message).map_err(|_| ())?;
    socket
        .send(Message::Text(text.into()))
        .await
        .map_err(|_| ())
}

async fn handle(live: &Live, subscribed: &mut HashSet<String>, text: &str) -> Vec<ServerMessage> {
    let message = match serde_json::from_str::<ClientMessage>(text) {
        Ok(message) => message,
        Err(problem) => return vec![error(None, format!("invalid message: {problem}"))],
    };
    match message {
        ClientMessage::Subscribe { project } => {
            // listen first: a change landing while the snapshot is built is a delta above its revision
            subscribed.insert(project.clone());
            let reply = snapshot_or_error(live, &project).await;
            if matches!(reply, ServerMessage::Error { .. }) {
                subscribed.remove(&project);
            }
            vec![reply]
        }
        ClientMessage::Unsubscribe { project } => {
            subscribed.remove(&project);
            Vec::new()
        }
        ClientMessage::Open { project, path } => vec![open_file(live, project, path).await],
        ClientMessage::Edit {
            project,
            path,
            changes,
        } => vec![
            edit(live, project, path, move |workspace, rel| {
                workspace.edit(rel, &changes)
            })
            .await,
        ],
        ClientMessage::Replace {
            project,
            path,
            text,
        } => vec![
            edit(live, project, path, move |workspace, rel| {
                workspace.replace(rel, &text)
            })
            .await,
        ],
    }
}

async fn snapshot_or_error(live: &Live, project: &str) -> ServerMessage {
    match snapshot(live, project).await {
        Ok(message) => message,
        Err(problem) => error(Some(project), problem),
    }
}

async fn snapshot(live: &Live, project: &str) -> Result<ServerMessage, LiveError> {
    let handle = live.open(project).await?;
    let (revision, graph) = handle
        .read(|workspace| (workspace.revision(), workspace.graph().clone()))
        .await;
    Ok(ServerMessage::Snapshot {
        project: project.to_owned(),
        revision,
        graph,
    })
}

async fn open_file(live: &Live, project: String, path: String) -> ServerMessage {
    let handle = match live.open(&project).await {
        Ok(handle) => handle,
        Err(problem) => return error(Some(&project), problem),
    };
    let wanted = path.clone();
    let found = handle
        .read(move |workspace| {
            workspace
                .source(&wanted)
                .map(|text| (workspace.revision(), text.to_owned()))
        })
        .await;
    match found {
        Some((revision, text)) => ServerMessage::File {
            project,
            path,
            text,
            revision,
        },
        None => error(Some(&project), format!("unknown file {path:?}")),
    }
}

async fn edit(
    live: &Live,
    project: String,
    path: String,
    work: impl FnOnce(
        &mut crate::incremental::Workspace,
        &str,
    ) -> Result<Change, crate::incremental::WorkspaceError>
    + Send
    + 'static,
) -> ServerMessage {
    let handle = match live.open(&project).await {
        Ok(handle) => handle,
        Err(problem) => return error(Some(&project), problem),
    };
    let rel = path.clone();
    match live
        .mutate(&handle, move |workspace| work(workspace, &rel))
        .await
    {
        Ok(change) => ServerMessage::Edited {
            project,
            path,
            revision: change.revision,
        },
        Err(problem) => error(Some(&project), problem),
    }
}
