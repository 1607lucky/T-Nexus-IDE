use std::path::PathBuf;

use anyhow::{anyhow, Context};
use axum::extract::{Query, State};
use axum::Json;
use serde::Deserialize;
use serde_json::{json, Value};

use crate::extras_crud::{self, SaveMcpBody, SaveRuleBody};
use crate::git;
use crate::http::{App, AppError};

#[derive(Deserialize)]
pub struct NameQuery {
    pub name: String,
}

#[derive(Deserialize)]
pub struct RootQuery {
    #[serde(default)]
    pub root: Option<String>,
}

#[derive(Deserialize)]
pub struct DiffQuery {
    pub path: String,
    #[serde(default)]
    pub root: Option<String>,
}

#[derive(Deserialize)]
pub struct CommitBody {
    pub message: String,
    #[serde(default)]
    pub root: Option<String>,
}

#[derive(Deserialize)]
pub struct CheckoutBody {
    pub branch: String,
    #[serde(default)]
    pub create: bool,
    #[serde(default)]
    pub root: Option<String>,
}

#[derive(Deserialize, Default)]
pub struct MergeWorktreeBody {
    #[serde(default)]
    pub root: Option<String>,
}

#[derive(Deserialize)]
pub struct ExecBody {
    pub command: String,
    #[serde(default)]
    pub root: Option<String>,
}

async fn resolve_target_root(app: &App, requested: Option<&str>) -> Result<PathBuf, AppError> {
    let ws = app.host.workspace.lock().await.clone();
    if let Some(raw) = requested.map(str::trim).filter(|s| !s.is_empty()) {
        let allowed = ws.roots.iter().any(|r| r == raw) || ws.primary.as_deref() == Some(raw);
        if !allowed {
            return Err(AppError::from(anyhow!("指定目录不在当前工作空间内")));
        }
        return Ok(PathBuf::from(raw));
    }
    ws.primary
        .map(PathBuf::from)
        .ok_or_else(|| AppError::from(anyhow!("当前会话未绑定本地项目目录")))
}

pub async fn get_git_status(
    State(app): State<App>,
    Query(q): Query<RootQuery>,
) -> Result<Json<Value>, AppError> {
    let Ok(root) = resolve_target_root(&app, q.root.as_deref()).await else {
        return Ok(Json(json!({
            "is_repo": false,
            "branch": "",
            "branches": [],
            "files": [],
            "is_worktree": false
        })));
    };
    let info = tokio::task::spawn_blocking(move || git::git_status(&root))
        .await
        .context("git status task join")?;
    Ok(Json(json!(info)))
}

pub async fn get_git_diff(
    State(app): State<App>,
    Query(q): Query<DiffQuery>,
) -> Result<Json<Value>, AppError> {
    let root = resolve_target_root(&app, q.root.as_deref()).await?;
    let diff = tokio::task::spawn_blocking(move || git::git_file_diff(&root, &q.path))
        .await
        .context("git diff task join")??;
    Ok(Json(json!(diff)))
}

pub async fn post_git_commit(
    State(app): State<App>,
    Json(body): Json<CommitBody>,
) -> Result<Json<Value>, AppError> {
    let root = resolve_target_root(&app, body.root.as_deref()).await?;
    let root2 = root.clone();
    let summary = tokio::task::spawn_blocking(move || git::git_commit(&root, &body.message))
        .await
        .context("git commit task join")??;
    let status = tokio::task::spawn_blocking(move || git::git_status(&root2))
        .await
        .context("git status task join")?;
    Ok(Json(json!({ "summary": summary, "status": status })))
}

pub async fn post_git_checkout(
    State(app): State<App>,
    Json(body): Json<CheckoutBody>,
) -> Result<Json<Value>, AppError> {
    let root = resolve_target_root(&app, body.root.as_deref()).await?;
    let status =
        tokio::task::spawn_blocking(move || git::git_checkout(&root, &body.branch, body.create))
            .await
            .context("git checkout task join")??;
    Ok(Json(json!(status)))
}

pub async fn post_git_merge_worktree(
    State(app): State<App>,
    body: Option<Json<MergeWorktreeBody>>,
) -> Result<Json<Value>, AppError> {
    let requested = body.and_then(|Json(b)| b.root);
    let root = resolve_target_root(&app, requested.as_deref()).await?;
    let summary = tokio::task::spawn_blocking(move || git::git_merge_worktree(&root))
        .await
        .context("git merge worktree task join")??;
    Ok(Json(json!({ "summary": summary })))
}

pub async fn post_quick_exec(
    State(app): State<App>,
    Json(body): Json<ExecBody>,
) -> Result<Json<Value>, AppError> {
    let root = resolve_target_root(&app, body.root.as_deref()).await?;
    let res = tokio::task::spawn_blocking(move || git::run_quick_command(&root, &body.command))
        .await
        .context("quick exec task join")??;
    Ok(Json(json!(res)))
}

pub async fn get_rule_content(Query(q): Query<NameQuery>) -> Result<Json<Value>, AppError> {
    let content = extras_crud::read_rule(&q.name)?;
    Ok(Json(json!({ "name": q.name, "content": content })))
}

pub async fn save_rule(Json(body): Json<SaveRuleBody>) -> Result<Json<Value>, AppError> {
    let rules = extras_crud::save_rule(&body.name, &body.content)?;
    Ok(Json(json!({ "rules": rules })))
}

pub async fn delete_rule(Json(body): Json<NameQuery>) -> Result<Json<Value>, AppError> {
    let rules = extras_crud::delete_rule(&body.name)?;
    Ok(Json(json!({ "rules": rules })))
}

pub async fn save_mcp(Json(body): Json<SaveMcpBody>) -> Result<Json<Value>, AppError> {
    let servers = extras_crud::save_mcp_server(body)?;
    Ok(Json(json!({ "servers": servers })))
}

pub async fn delete_mcp(Json(body): Json<NameQuery>) -> Result<Json<Value>, AppError> {
    let servers = extras_crud::delete_mcp_server(&body.name)?;
    Ok(Json(json!({ "servers": servers })))
}

pub async fn probe_mcp(State(app): State<App>) -> Result<Json<Value>, AppError> {
    let ws = app.host.workspace.lock().await.clone();
    let root = ws.primary.unwrap_or_else(|| ".".to_string());
    let daemon = app.host.daemon().await?;
    let res = daemon
        .request("mcp/status", json!({ "workspace_root": root }))
        .await?;
    Ok(Json(res))
}

#[derive(Deserialize)]
pub struct JobIdBody {
    pub job_id: String,
}

#[derive(Deserialize)]
pub struct JobStdinBody {
    pub job_id: String,
    pub input: String,
}

pub async fn list_jobs(State(app): State<App>) -> Result<Json<Value>, AppError> {
    let daemon = app.host.daemon().await?;
    let res = daemon.request("jobs/list", json!({})).await?;
    Ok(Json(res))
}

pub async fn kill_job(
    State(app): State<App>,
    Json(body): Json<JobIdBody>,
) -> Result<Json<Value>, AppError> {
    let daemon = app.host.daemon().await?;
    let res = daemon
        .request("jobs/kill", json!({ "job_id": body.job_id }))
        .await?;
    Ok(Json(res))
}

pub async fn send_job_stdin(
    State(app): State<App>,
    Json(body): Json<JobStdinBody>,
) -> Result<Json<Value>, AppError> {
    let daemon = app.host.daemon().await?;
    let res = daemon
        .request(
            "jobs/stdin",
            json!({ "job_id": body.job_id, "input": body.input }),
        )
        .await?;
    Ok(Json(res))
}

pub async fn clear_jobs(State(app): State<App>) -> Result<Json<Value>, AppError> {
    let daemon = app.host.daemon().await?;
    let res = daemon.request("jobs/clear", json!({})).await?;
    Ok(Json(res))
}
