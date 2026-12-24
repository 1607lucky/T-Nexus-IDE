use std::collections::HashSet;
use std::sync::{Mutex, OnceLock};

use anyhow::Result;
use serde_json::{json, Value};

use crate::host::HostState;
use crate::settings::load_settings;

fn inflight_builds() -> &'static Mutex<HashSet<String>> {
    static SET: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();
    SET.get_or_init(|| Mutex::new(HashSet::new()))
}

pub async fn context_report(state: &HostState, payload: &Value) -> Result<Vec<Value>> {
    let workspace = crate::context::resolve_payload_workspace(state, payload).await;
    let root = match workspace.primary.clone() {
        Some(primary) => primary,
        None => {
            let unbound = crate::paths::tnexus_home().join("unbound");
            let _ = std::fs::create_dir_all(&unbound);
            unbound.display().to_string()
        }
    };
    let settings = load_settings();
    let window = Some(crate::model_meta::effective_context_window(&settings).tokens);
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

pub async fn index_status(state: &HostState, payload: &Value) -> Result<Vec<Value>> {
    let workspace = crate::context::resolve_payload_workspace(state, payload).await;
    let Some(root) = workspace.primary.clone() else {
        return Ok(vec![json!({
            "type": "index/status",
            "payload": { "indexed": false, "error": "No workspace folder open" }
        })]);
    };
    let Ok(daemon) = state.daemon().await else {
        tracing::warn!("index/status deferred until daemon is ready");
        return Ok(vec![]);
    };
    // A transient daemon failure must not flip the pill to 未索引: retry once,
    // and if it still fails emit nothing so the UI keeps its previous state.
    let mut result = daemon
        .request("index/status", json!({ "workspace_root": root }))
        .await;
    if result.is_err() {
        state.invalidate_daemon().await;
        if let Ok(retry_daemon) = state.daemon().await {
            result = retry_daemon
                .request("index/status", json!({ "workspace_root": root }))
                .await;
        }
    }
    match result {
        Ok(stats) => {
            if stats.get("indexed").and_then(Value::as_bool) == Some(false) {
                spawn_auto_index(state, root).await;
                return Ok(vec![json!({
                    "type": "index/status",
                    "payload": { "indexing": true }
                })]);
            }
            Ok(vec![json!({ "type": "index/status", "payload": stats })])
        }
        Err(err) => {
            tracing::warn!("index/status unavailable, keeping previous UI state: {err:#}");
            Ok(vec![])
        }
    }
}

async fn spawn_auto_index(state: &HostState, root: String) {
    let inserted = inflight_builds()
        .lock()
        .map(|mut set| set.insert(root.clone()))
        .unwrap_or(false);
    if !inserted {
        return;
    }
    let Ok(daemon) = state.daemon().await else {
        if let Ok(mut set) = inflight_builds().lock() {
            set.remove(&root);
        }
        return;
    };
    let events = state.events.clone();
    tokio::spawn(async move {
        let payload = match daemon
            .request("index/build", json!({ "workspace_root": root }))
            .await
        {
            Ok(stats) => stats,
            Err(err) => {
                tracing::warn!("background auto-index failed for {root}: {err:#}");
                json!({ "error": err.to_string() })
            }
        };
        if let Ok(mut set) = inflight_builds().lock() {
            set.remove(&root);
        }
        let _ = events.send(json!({ "type": "index/status", "payload": payload }));
    });
}

pub async fn index_build(state: &HostState, payload: &Value) -> Result<Vec<Value>> {
    let workspace = crate::context::resolve_payload_workspace(state, payload).await;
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
