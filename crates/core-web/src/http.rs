use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::Arc;

use anyhow::{Context, Result};
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{Query, State};
use axum::http::StatusCode;
use axum::response::IntoResponse;
use axum::routing::{get, post, put};
use axum::{Json, Router};
use futures_util::{SinkExt, StreamExt};
use serde::Deserialize;
use serde_json::{json, Value};
use tower_http::cors::CorsLayer;
use tower_http::services::{ServeDir, ServeFile};
use tracing::{info, warn};

use crate::files;
use crate::host::{handle_host_message, HostState};
use crate::http_extra;
use crate::http_git;
use crate::paths::web_port;
use crate::reconcile;
use crate::targets;
use crate::update_http;
use crate::workspace::{self, WorkspaceState};

#[derive(Clone)]
pub struct App {
    pub host: Arc<HostState>,
}

pub async fn serve() -> Result<()> {
    crate::sessions::reset_inflight_tabs();
    let host = Arc::new(HostState::new(load_saved_workspace()));
    let app = App {
        host: Arc::clone(&host),
    };
    write_pid_file();
    spawn_daemon_forwarder(Arc::clone(&host));
    spawn_update_auto_check(app.clone());
    let dist = web_dist();
    let index = dist.join("index.html");
    let router = Router::new()
        .route("/api/health", get(health))
        .route("/api/workspace", get(get_workspace))
        .route("/api/workspace/open", post(open_workspace))
        .route("/api/workspace/create", post(create_workspace))
        .route("/api/workspace/add-folder", post(add_workspace_folder))
        .route("/api/workspace/roots", post(workspace_roots))
        .route("/api/workspace/close", post(close_workspace))
        .route("/api/targets", get(http_extra::list_targets))
        .route("/api/targets/create", post(http_extra::create_target))
        .route("/api/targets/register", post(http_extra::register_target))
        .route("/api/targets/worktree", post(http_extra::create_worktree))
        .route("/api/targets/remove", post(http_extra::remove_target))
        .route("/api/dialog/pick", post(http_extra::pick_native_dialog))
        .route(
            "/api/settings",
            get(http_extra::get_settings).put(http_extra::put_settings),
        )
        .route("/api/settings/test", post(http_extra::test_settings))
        .route("/api/update/status", get(update_http::get_status))
        .route("/api/update/check", post(update_http::post_check))
        .route("/api/update/download", post(update_http::post_download))
        .route("/api/update/apply", post(update_http::post_apply))
        .route(
            "/api/editor/open-workspace",
            post(http_extra::open_in_editor),
        )
        .route("/api/rules", get(http_extra::get_rules))
        .route("/api/rules/content", get(http_git::get_rule_content))
        .route("/api/rules/save", post(http_git::save_rule))
        .route("/api/rules/delete", post(http_git::delete_rule))
        .route("/api/rules/toggle", post(http_extra::toggle_rule))
        .route("/api/mcp", get(http_extra::get_mcp))
        .route("/api/mcp/save", post(http_git::save_mcp))
        .route("/api/mcp/delete", post(http_git::delete_mcp))
        .route("/api/mcp/probe", post(http_git::probe_mcp))
        .route("/api/mcp/toggle", post(http_extra::toggle_mcp))
        .route("/api/git/status", get(http_git::get_git_status))
        .route("/api/git/diff", get(http_git::get_git_diff))
        .route("/api/git/commit", post(http_git::post_git_commit))
        .route("/api/git/checkout", post(http_git::post_git_checkout))
        .route(
            "/api/git/merge-worktree",
            post(http_git::post_git_merge_worktree),
        )
        .route("/api/terminal/exec", post(http_git::post_quick_exec))
        .route("/api/jobs", get(http_git::list_jobs))
        .route("/api/jobs/kill", post(http_git::kill_job))
        .route("/api/jobs/stdin", post(http_git::send_job_stdin))
        .route(
            "/api/diagnostics/export",
            post(crate::diagnostics::post_export),
        )
        .route("/api/file/open", post(open_file))
        .route("/api/fs/browse", get(browse))
        .route("/api/fs/list", get(list_files))
        .route("/api/fs/read", get(read_file))
        .route("/api/fs/write", put(write_file))
        .route("/api/host", get(host_ws))
        .route_service("/s/*path", ServeFile::new(index.clone()))
        .route_service("/settings", ServeFile::new(index.clone()))
        .route_service("/settings/", ServeFile::new(index.clone()))
        .route_service("/settings/*path", ServeFile::new(index.clone()))
        .fallback_service(ServeDir::new(&dist).not_found_service(ServeFile::new(index)))
        .layer(CorsLayer::permissive())
        .with_state(app);
    let addr = SocketAddr::from(([127, 0, 0, 1], web_port()));
    info!("T-Nexus web IDE http://{addr}");
    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .with_context(|| format!("bind {addr}"))?;
    axum::serve(listener, router).await?;
    Ok(())
}

async fn health() -> Json<Value> {
    Json(json!({ "ok": true, "name": "T-Nexus IDE" }))
}

fn write_pid_file() {
    let _ = std::fs::create_dir_all(crate::paths::tnexus_home());
    let _ = std::fs::write(
        crate::paths::tnexus_home().join("web.pid"),
        std::process::id().to_string(),
    );
}

fn spawn_update_auto_check(app: App) {
    tokio::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_secs(3)).await;
        loop {
            update_http::auto_check_event(&app).await;
            tokio::time::sleep(std::time::Duration::from_secs(6 * 3600)).await;
        }
    });
}

async fn get_workspace(State(app): State<App>) -> Json<WorkspaceState> {
    Json(app.host.workspace.lock().await.clone())
}

#[derive(Deserialize)]
struct PathBody {
    path: String,
}

async fn open_workspace(
    State(app): State<App>,
    Json(body): Json<PathBody>,
) -> Result<Json<WorkspaceState>, AppError> {
    let state = workspace::open_workspace(std::path::Path::new(&body.path))?;
    persist_workspace(&app, state).await
}

#[derive(Deserialize)]
struct CreateBody {
    parent: String,
    name: String,
}

async fn create_workspace(
    State(app): State<App>,
    Json(body): Json<CreateBody>,
) -> Result<Json<WorkspaceState>, AppError> {
    let state = workspace::create_workspace(std::path::Path::new(&body.parent), &body.name)?;
    persist_workspace(&app, state).await
}

async fn workspace_roots(
    Json(body): Json<PathBody>,
) -> Result<Json<Vec<WorkspaceRootInfo>>, AppError> {
    let roots = tokio::task::spawn_blocking(move || {
        workspace::workspace_roots(std::path::Path::new(&body.path))
    })
    .await
    .map_err(|err| anyhow::anyhow!("workspace roots task failed: {err}"))??;
    let out = roots
        .into_iter()
        .map(|(name, path)| WorkspaceRootInfo { name, path })
        .collect();
    Ok(Json(out))
}

#[derive(serde::Serialize)]
struct WorkspaceRootInfo {
    name: String,
    path: String,
}

async fn add_workspace_folder(
    State(app): State<App>,
    Json(body): Json<PathBody>,
) -> Result<Json<WorkspaceState>, AppError> {
    let current = app.host.workspace.lock().await.clone();
    let state = tokio::task::spawn_blocking(move || {
        workspace::add_folder(&current, std::path::Path::new(&body.path))
    })
    .await
    .map_err(|err| anyhow::anyhow!("add folder task failed: {err}"))??;
    persist_workspace(&app, state).await
}

async fn close_workspace(State(app): State<App>) -> Result<Json<WorkspaceState>, AppError> {
    persist_workspace(&app, WorkspaceState::default()).await
}

async fn open_file(
    State(app): State<App>,
    Json(body): Json<PathBody>,
) -> Result<Json<Value>, AppError> {
    let current = app.host.workspace.lock().await.clone();
    let state = workspace::open_file(std::path::Path::new(&body.path), &current)?;
    persist_workspace_state(&app, state.clone()).await?;
    let content = state
        .open_file
        .as_ref()
        .and_then(|path| std::fs::read_to_string(path).ok())
        .unwrap_or_default();
    Ok(Json(json!({ "workspace": state, "content": content })))
}

#[derive(Deserialize)]
struct BrowseQuery {
    path: Option<String>,
}

async fn browse(Query(query): Query<BrowseQuery>) -> Result<Json<Value>, AppError> {
    let path = query.path.unwrap_or_default();
    let (resolved, entries) = files::browse(std::path::Path::new(&path))?;
    Ok(Json(json!({
        "path": resolved.display().to_string(),
        "entries": entries
    })))
}

async fn list_files(
    State(app): State<App>,
    Query(query): Query<BrowseQuery>,
) -> Result<Json<Value>, AppError> {
    let workspace = app.host.workspace.lock().await.clone();
    let entries = files::list_workspace(&workspace, query.path.as_deref().unwrap_or(""))?;
    Ok(Json(json!({ "entries": entries })))
}

async fn read_file(
    State(app): State<App>,
    Query(query): Query<BrowseQuery>,
) -> Result<Json<Value>, AppError> {
    let workspace = app.host.workspace.lock().await.clone();
    let path = query.path.unwrap_or_default();
    let content = files::read_workspace_file(&workspace, &path)?;
    Ok(Json(json!({ "path": path, "content": content })))
}

#[derive(Deserialize)]
struct WriteBody {
    path: String,
    content: String,
}

async fn write_file(
    State(app): State<App>,
    Json(body): Json<WriteBody>,
) -> Result<Json<Value>, AppError> {
    let workspace = app.host.workspace.lock().await.clone();
    files::write_workspace_file(&workspace, &body.path, &body.content)?;
    Ok(Json(json!({ "ok": true })))
}

async fn host_ws(ws: WebSocketUpgrade, State(app): State<App>) -> impl IntoResponse {
    ws.on_upgrade(move |socket| handle_socket(socket, app))
}

async fn handle_socket(socket: WebSocket, app: App) {
    let (mut sender, mut receiver) = socket.split();
    let mut events = app.host.events.subscribe();
    loop {
        tokio::select! {
            incoming = receiver.next() => {
                let Some(Ok(Message::Text(text))) = incoming else { break; };
                let parsed: Value = match serde_json::from_str(&text) {
                    Ok(v) => v,
                    Err(_) => continue,
                };
                match handle_host_message(&app.host, parsed).await {
                    Ok(replies) => {
                        for reply in replies {
                            if sender.send(Message::Text(reply.to_string())).await.is_err() {
                                return;
                            }
                        }
                    }
                    Err(err) => {
                        let payload = json!({ "type": "index/status", "payload": { "error": err.to_string() } });
                        let _ = sender.send(Message::Text(payload.to_string())).await;
                    }
                }
            }
            event = events.recv() => {
                match event {
                    Ok(event) => {
                        if sender.send(Message::Text(event.to_string())).await.is_err() {
                            return;
                        }
                    }
                    Err(tokio::sync::broadcast::error::RecvError::Lagged(dropped)) => {
                        warn!("websocket event stream lagged, dropped {dropped} events");
                        let resync = json!({ "type": "ui/daemonRestarted", "payload": {} });
                        if sender.send(Message::Text(resync.to_string())).await.is_err() {
                            return;
                        }
                    }
                    Err(_) => return,
                }
            }
        }
    }
}

fn spawn_daemon_forwarder(host: Arc<HostState>) {
    reconcile::spawn_forwarder(host);
}

async fn persist_workspace(
    app: &App,
    state: WorkspaceState,
) -> Result<Json<WorkspaceState>, AppError> {
    persist_workspace_state(app, state.clone()).await?;
    Ok(Json(state))
}

async fn persist_workspace_state(app: &App, state: WorkspaceState) -> Result<(), AppError> {
    let _ = targets::record_workspace_state(&state);
    *app.host.workspace.lock().await = state.clone();
    let dir = crate::paths::tnexus_home();
    std::fs::create_dir_all(&dir)?;
    std::fs::write(
        dir.join("web-workspace.json"),
        format!("{}\n", serde_json::to_string_pretty(&state)?),
    )?;
    Ok(())
}

fn load_saved_workspace() -> WorkspaceState {
    std::fs::read_to_string(crate::paths::tnexus_home().join("web-workspace.json"))
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default()
}

fn web_dist() -> PathBuf {
    if let Ok(path) = std::env::var("TNEXUS_WEB_DIST") {
        return PathBuf::from(path);
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            let mut candidates = vec![dir.join("web-dist")];
            if let Some(parent) = dir.parent() {
                candidates.push(parent.join("web-dist"));
            }
            for candidate in candidates {
                if candidate.join("index.html").is_file() {
                    return candidate;
                }
            }
        }
    }
    let cwd = std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."));
    let dist = cwd.join("packages/web-ide/dist");
    if dist.join("index.html").is_file() {
        dist
    } else {
        cwd.join("packages/webview-ui/dist")
    }
}

pub struct AppError(anyhow::Error);

impl<E: Into<anyhow::Error>> From<E> for AppError {
    fn from(err: E) -> Self {
        Self(err.into())
    }
}

impl IntoResponse for AppError {
    fn into_response(self) -> axum::response::Response {
        (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": self.0.to_string() })),
        )
            .into_response()
    }
}
