use anyhow::Context;
use axum::extract::State;
use axum::Json;
use serde::Deserialize;
use serde_json::{json, Value};

use crate::dialog::{self, DialogMode, DialogResult};
use crate::extras::{self, TestConnectionBody};
use crate::http::{App, AppError};
use crate::settings::{self, WebSettings};
use crate::targets::{self, TargetKind};

#[derive(Deserialize)]
pub struct CreateTargetBody {
    pub kind: TargetKind,
    pub parent: String,
    pub name: String,
}

#[derive(Deserialize)]
pub struct RegisterPathBody {
    pub path: String,
}

pub async fn list_targets() -> Json<Value> {
    Json(json!({
        "targets": targets::list_targets(),
        "defaultParent": targets::default_parent()
    }))
}

pub async fn create_target(Json(body): Json<CreateTargetBody>) -> Result<Json<Value>, AppError> {
    let (target, list) =
        targets::create_target(body.kind, std::path::Path::new(&body.parent), &body.name)?;
    Ok(Json(json!({ "target": target, "targets": list })))
}

pub async fn register_target(Json(body): Json<RegisterPathBody>) -> Result<Json<Value>, AppError> {
    let (target, list) = targets::register_target(std::path::Path::new(&body.path))?;
    Ok(Json(json!({ "target": target, "targets": list })))
}

#[derive(Deserialize)]
pub struct WorktreeBody {
    pub path: String,
    #[serde(default)]
    pub name: String,
}

pub async fn create_worktree(Json(body): Json<WorktreeBody>) -> Result<Json<Value>, AppError> {
    let (target, list) = tokio::task::spawn_blocking(move || {
        targets::create_worktree_target(std::path::Path::new(&body.path), &body.name)
    })
    .await
    .context("worktree task join failed")??;
    Ok(Json(json!({ "target": target, "targets": list })))
}

pub async fn remove_target(Json(body): Json<RegisterPathBody>) -> Result<Json<Value>, AppError> {
    let list = targets::remove_target(&body.path)?;
    Ok(Json(json!({ "targets": list })))
}

#[derive(Deserialize)]
pub struct DialogPickBody {
    pub mode: DialogMode,
    pub prompt: Option<String>,
    #[serde(rename = "defaultDir")]
    pub default_dir: Option<String>,
}

pub async fn pick_native_dialog(Json(body): Json<DialogPickBody>) -> Result<Json<Value>, AppError> {
    let result = tokio::task::spawn_blocking(move || {
        dialog::pick_native(
            body.mode,
            body.prompt.as_deref(),
            body.default_dir.as_deref(),
        )
    })
    .await
    .context("dialog task join failed")??;
    match result {
        DialogResult::Picked(path) => Ok(Json(json!({ "cancelled": false, "path": path }))),
        DialogResult::Cancelled => Ok(Json(json!({ "cancelled": true, "path": null }))),
    }
}

pub async fn get_settings() -> Json<Value> {
    Json(settings_response(&settings::load_settings()))
}

pub async fn put_settings(
    State(app): State<App>,
    Json(body): Json<WebSettings>,
) -> Result<Json<Value>, AppError> {
    let saved = settings::save_settings(body)?;
    crate::model_meta::maybe_probe_models_bg(&saved, app.host.events.clone());
    let _ = app.host.events.send(crate::context::models_message());
    Ok(Json(settings_response(&saved)))
}

fn settings_response(s: &WebSettings) -> Value {
    let mut val = serde_json::to_value(s).unwrap_or_else(|_| json!({}));
    let resolved = crate::model_meta::effective_context_window(s);
    if let Some(obj) = val.as_object_mut() {
        obj.insert("resolved_context_window".into(), json!(resolved.tokens));
        obj.insert(
            "resolved_context_source".into(),
            json!(resolved.source.as_str()),
        );
    }
    val
}

pub async fn test_settings(
    State(app): State<App>,
    Json(body): Json<TestConnectionBody>,
) -> Json<Value> {
    let result = extras::test_llm_connection(body).await;
    if result.ok {
        let _ = app.host.events.send(crate::context::models_message());
    }
    Json(json!(result))
}

#[derive(Deserialize)]
pub struct OpenEditorBody {
    pub path: Option<String>,
    pub line: Option<u64>,
    pub editor: Option<String>,
}

pub async fn open_in_editor(
    State(app): State<App>,
    Json(body): Json<OpenEditorBody>,
) -> Result<Json<Value>, AppError> {
    let workspace = app.host.workspace.lock().await.clone();
    let target = match body
        .path
        .map(|p| p.trim().to_string())
        .filter(|p| !p.is_empty())
    {
        Some(raw) if !std::path::Path::new(&raw).is_absolute() => {
            crate::files::resolve_in_workspace(&workspace, &raw)?
                .display()
                .to_string()
        }
        Some(abs) => abs,
        None => workspace
            .workspace_file
            .or(workspace.primary)
            .context("no project or workspace selected")?,
    };
    crate::editor_open::open_with_editor(body.editor.as_deref(), &target, body.line)?;
    Ok(Json(json!({ "ok": true, "path": target })))
}

#[derive(Deserialize)]
pub struct ToggleBody {
    pub name: String,
    pub enabled: bool,
}

pub async fn get_rules() -> Json<Value> {
    Json(json!({ "rules": extras::list_rules() }))
}

pub async fn toggle_rule(Json(body): Json<ToggleBody>) -> Result<Json<Value>, AppError> {
    Ok(Json(
        json!({ "rules": extras::toggle_rule(&body.name, body.enabled)? }),
    ))
}

pub async fn get_mcp() -> Json<Value> {
    Json(json!({ "servers": extras::list_mcp_servers() }))
}

pub async fn toggle_mcp(Json(body): Json<ToggleBody>) -> Result<Json<Value>, AppError> {
    Ok(Json(
        json!({ "servers": extras::toggle_mcp_server(&body.name, body.enabled)? }),
    ))
}

pub async fn get_skills() -> Json<Value> {
    Json(json!({ "skills": crate::skills_extra::list_global_skills() }))
}

#[derive(Deserialize)]
pub struct ToggleBatchBody {
    pub names: Vec<String>,
    pub enabled: bool,
}

pub async fn toggle_skill(Json(body): Json<ToggleBody>) -> Result<Json<Value>, AppError> {
    Ok(Json(json!({
        "skills": crate::skills_extra::toggle_global_skill(&body.name, body.enabled)?
    })))
}

pub async fn toggle_skills_batch(
    Json(body): Json<ToggleBatchBody>,
) -> Result<Json<Value>, AppError> {
    Ok(Json(json!({
        "skills": crate::skills_extra::toggle_global_skills_batch(&body.names, body.enabled)?
    })))
}
