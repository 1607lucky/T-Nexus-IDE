use axum::extract::State;
use axum::Json;
use serde::Deserialize;
use serde_json::{json, Value};

use crate::http::{App, AppError};
use crate::update;

#[derive(Deserialize, Default)]
pub struct CheckBody {
    #[serde(default)]
    pub force: bool,
}

#[derive(Deserialize)]
pub struct DownloadBody {
    pub version: Option<String>,
    #[serde(rename = "assetName")]
    pub asset_name: Option<String>,
}

#[derive(Deserialize)]
pub struct ApplyBody {
    pub version: String,
    #[serde(default = "default_restart")]
    pub restart: bool,
}

fn default_restart() -> bool {
    true
}

pub async fn get_status() -> Json<Value> {
    Json(json!(update::status()))
}

pub async fn post_check(Json(body): Json<CheckBody>) -> Result<Json<Value>, AppError> {
    let result = update::check(body.force).await?;
    Ok(Json(json!(result)))
}

pub async fn post_download(Json(body): Json<DownloadBody>) -> Result<Json<Value>, AppError> {
    let result = update::download(body.version, body.asset_name).await?;
    Ok(Json(json!(result)))
}

pub async fn post_apply(
    State(_app): State<App>,
    Json(body): Json<ApplyBody>,
) -> Result<Json<Value>, AppError> {
    let result = tokio::task::spawn_blocking(move || update::apply(&body.version, body.restart))
        .await
        .map_err(|err| anyhow::anyhow!("apply task join failed: {err}"))??;
    #[cfg(windows)]
    if result.restarting && std::env::var("TNEXUS_UPDATE_NO_EXIT").ok().as_deref() != Some("1") {
        tokio::spawn(async move {
            tokio::time::sleep(std::time::Duration::from_millis(600)).await;
            std::process::exit(0);
        });
    }
    Ok(Json(json!(result)))
}

pub async fn auto_check_event(app: &App) {
    if !crate::settings::load_settings().auto_check_updates {
        return;
    }
    match update::check(false).await {
        Ok(result) if result.has_update => {
            let _ = app.host.events.send(json!({
                "type": "ui/updateAvailable",
                "payload": result
            }));
        }
        Ok(_) => {}
        Err(err) => {
            tracing::debug!("auto update check skipped: {err:#}");
        }
    }
}
