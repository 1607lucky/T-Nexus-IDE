//! Daemon reconnection reconciliation.
//!
//! When the host's TCP connection to the daemon dies mid-run, every in-flight
//! `agent/event` notification — including the terminal `error` + `done` pair —
//! is lost in transit. The webview would otherwise stay busy ("streaming")
//! forever. On every (re)connect the forwarder diffs its tracked active
//! requests against the daemon registry (`agent/activeRequests`) and
//! synthesizes terminal events for the requests that vanished.

use std::collections::HashSet;
use std::sync::Arc;

use serde_json::{json, Value};
use tracing::warn;

use crate::daemon::DaemonClient;
use crate::host::HostState;

/// Maintains the long-lived daemon connection: forwards `agent/event`-style
/// daemon notifications to the UI broadcast, reconciles dropped runs after
/// every reconnect, and drops the cached client so the next call reconnects.
pub fn spawn_forwarder(host: Arc<HostState>) {
    tokio::spawn(async move {
        loop {
            if crate::update_restart::is_shutting_down() {
                break;
            }
            let client = match host.daemon().await {
                Ok(client) => client,
                Err(_) => {
                    tokio::time::sleep(std::time::Duration::from_secs(2)).await;
                    continue;
                }
            };
            // Newly (re)connected: finalize runs whose terminal events were
            // lost while the previous connection was down, and push fresh
            // workspace index status to any already-connected UI tabs.
            reconcile_dropped_requests(&host, &client, "daemon-reconnected").await;
            let host_for_index = Arc::clone(&host);
            tokio::spawn(async move {
                if let Ok(frames) =
                    crate::host_index::index_status(&host_for_index, &serde_json::Value::Null).await
                {
                    for frame in frames {
                        let _ = host_for_index.events.send(frame);
                    }
                }
            });
            let mut rx = client.subscribe();
            let closed = Arc::clone(&client);
            loop {
                let connection_lost = tokio::select! {
                    event = rx.recv() => {
                        match event {
                            Ok(event) => {
                                if let Some(method) = event.get("method").and_then(|v| v.as_str()) {
                                    let payload = event.get("params").cloned().unwrap_or(Value::Null);
                                    host.active.note_daemon_event(method, &payload);
                                    learn_context_limit_from_event(&host, method, &payload);
                                    let _ = host
                                        .events
                                        .send(json!({ "type": method, "payload": payload }));
                                }
                                false
                            }
                            Err(tokio::sync::broadcast::error::RecvError::Lagged(dropped)) => {
                                warn!("daemon event stream lagged, dropped {dropped} events");
                                // Do not pretend the daemon restarted. Signal an explicit
                                // resync so the client re-pulls the authoritative session
                                // snapshot (tabs + messages) instead of silently showing
                                // stale, half-streamed state.
                                let _ = host.events.send(json!({
                                    "type": "ui/resyncRequired",
                                    "payload": { "dropped": dropped }
                                }));
                                false
                            }
                            Err(_) => true,
                        }
                    }
                    _ = closed.closed() => true,
                };
                if connection_lost {
                    host.invalidate_daemon().await;
                    if crate::update_restart::is_shutting_down() {
                        return;
                    }
                    break;
                }
            }
        }
    });
}

/// Runs once after each daemon (re)connect. Best-effort: failures only log and
/// the next reconnect retries.
pub async fn reconcile_dropped_requests(host: &HostState, client: &DaemonClient, reason: &str) {
    let tracked = host.active.snapshot();
    if tracked.is_empty() {
        return;
    }
    let daemon_ids = match query_active_requests(client).await {
        Ok(ids) => ids,
        Err(err) => {
            warn!("daemon reconciliation failed: {err:#}");
            return;
        }
    };
    let dropped = diff_dropped(&tracked, &daemon_ids);
    for request_id in &dropped {
        host.active.mark_done(request_id);
        emit_synthetic_terminal_events(host, request_id);
    }
    if !dropped.is_empty() {
        warn!(
            "reconciled {} dropped agent request(s) after {reason}: {:?}",
            dropped.len(),
            dropped
        );
        let _ = host.events.send(json!({
            "type": "agent/requestsDropped",
            "payload": {
                "request_ids": dropped,
                "reason": reason,
            }
        }));
    }
}

/// Checks whether `request_id` is still active on the daemon, reconciling local
/// host tracking if the daemon has already finished or dropped it.
pub async fn is_request_active(host: &HostState, request_id: &str) -> bool {
    if request_id.is_empty() || !host.active.snapshot().contains(request_id) {
        return false;
    }
    let Ok(client) = host.daemon().await else {
        return true;
    };
    let Ok(daemon_ids) = query_active_requests(&client).await else {
        return true;
    };
    if !daemon_ids.contains(request_id) {
        host.active.mark_done(request_id);
        return false;
    }
    true
}

async fn query_active_requests(client: &DaemonClient) -> Result<HashSet<String>, anyhow::Error> {
    let result = client.request("agent/activeRequests", json!({})).await?;
    Ok(result
        .get("request_ids")
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(|v| v.as_str().map(ToOwned::to_owned))
                .collect()
        })
        .unwrap_or_default())
}

fn diff_dropped(tracked: &HashSet<String>, daemon_ids: &HashSet<String>) -> Vec<String> {
    let mut dropped: Vec<String> = tracked.difference(daemon_ids).cloned().collect();
    dropped.sort();
    dropped
}

/// Emits `error` + `done` agent events for a request whose terminal events
/// were lost. The `request_id` doubles as the assistant message id in the
/// webview, so these events finalize the streaming message in place.
fn emit_synthetic_terminal_events(host: &HostState, request_id: &str) {
    for kind in [
        json!({ "kind": "error", "message": "与后台服务的连接中断，该轮对话已终止，可点击重试。" }),
        json!({ "kind": "done" }),
    ] {
        let _ = host.events.send(json!({
            "type": "agent/event",
            "payload": {
                "session_id": "",
                "request_id": request_id,
                "seq": 0,
                "event": kind,
            }
        }));
    }
}

fn learn_context_limit_from_event(host: &HostState, method: &str, payload: &Value) {
    if method != "agent/event" {
        return;
    }
    let Some(ev) = payload.get("event") else {
        return;
    };
    let text = ev
        .get("message")
        .or_else(|| ev.get("phase"))
        .and_then(Value::as_str)
        .unwrap_or("");
    let Some(limit) = tnexus_protocol::parse_context_limit_from_error(text) else {
        return;
    };
    let settings = crate::settings::load_settings();
    if settings.context_window_tokens.is_some() {
        return;
    }
    crate::model_meta::record_single_limit(&settings.model, limit);
    let _ = host.events.send(crate::context::models_message());
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn diff_dropped_lists_tracked_ids_missing_from_daemon() {
        let tracked: HashSet<String> = ["req-a", "req-b", "req-live"]
            .iter()
            .map(|s| s.to_string())
            .collect();
        let daemon: HashSet<String> = ["req-live", "req-other"]
            .iter()
            .map(|s| s.to_string())
            .collect();
        let dropped = diff_dropped(&tracked, &daemon);
        assert_eq!(dropped, vec!["req-a".to_string(), "req-b".to_string()]);
    }

    #[test]
    fn diff_dropped_empty_when_daemon_covers_all() {
        let tracked: HashSet<String> = ["req-a"].iter().map(|s| s.to_string()).collect();
        let daemon: HashSet<String> = ["req-a", "req-b"].iter().map(|s| s.to_string()).collect();
        assert!(diff_dropped(&tracked, &daemon).is_empty());
    }
}
