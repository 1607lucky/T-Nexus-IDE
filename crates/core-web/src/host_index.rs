use anyhow::Result;
use serde_json::{json, Value};

use crate::host::HostState;
use crate::settings::load_settings;

pub async fn context_report(state: &HostState) -> Result<Vec<Value>> {
    let workspace = state.workspace.lock().await.clone();
    let Some(root) = workspace.primary.clone() else {
        return Ok(vec![json!({
            "type": "context/reportResult",
            "payload": { "error": "No workspace folder open" }
        })]);
    };
    let window = load_settings().context_window_tokens;
    let daemon = state.daemon().await?;
    match daemon
        .request(
            "context/report",
            json!({ "workspace_root": root, "context_window_tokens": window }),
        )
        .await
    {
        Ok(report) => Ok(vec![
            json!({ "type": "context/reportResult", "payload": report }),
        ]),
        Err(err) => Ok(vec![json!({
            "type": "context/reportResult",
            "payload": { "error": err.to_string() }
        })]),
    }
}

pub async fn index_status(state: &HostState) -> Result<Vec<Value>> {
    let workspace = state.workspace.lock().await.clone();
    let Some(root) = workspace.primary.clone() else {
        return Ok(vec![json!({
            "type": "index/status",
            "payload": { "indexed": false, "error": "No workspace folder open" }
        })]);
    };
    let daemon = state.daemon().await?;
    // A transient daemon failure must not flip the pill to 未索引: retry once,
    // and if it still fails emit nothing so the UI keeps its previous state.
    let mut result = daemon
        .request("index/status", json!({ "workspace_root": root }))
        .await;
    if result.is_err() {
        state.invalidate_daemon().await;
        result = state
            .daemon()
            .await?
            .request("index/status", json!({ "workspace_root": root }))
            .await;
    }
    match result {
        Ok(stats) => Ok(vec![json!({ "type": "index/status", "payload": stats })]),
        Err(err) => {
            tracing::warn!("index/status unavailable, keeping previous UI state: {err:#}");
            Ok(vec![])
        }
    }
}

pub async fn index_build(state: &HostState) -> Result<Vec<Value>> {
    let workspace = state.workspace.lock().await.clone();
    let Some(root) = workspace.primary.clone() else {
        return Ok(vec![json!({
            "type": "index/status",
            "payload": { "error": "No workspace folder open" }
        })]);
    };
    let daemon = state.daemon().await?;
    match daemon
        .request("index/build", json!({ "workspace_root": root }))
        .await
    {
        Ok(stats) => Ok(vec![json!({ "type": "index/status", "payload": stats })]),
        Err(err) => Ok(vec![json!({
            "type": "index/status",
            "payload": { "error": err.to_string() }
        })]),
    }
}
