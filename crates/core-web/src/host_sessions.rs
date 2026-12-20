use std::collections::HashSet;

use anyhow::Result;
use serde_json::{json, Value};

use crate::sessions::{self, SavedSession, SessionSummary};

pub async fn save_session(payload: Value) -> Result<Vec<Value>> {
    let session: SavedSession =
        serde_json::from_value(payload.get("session").cloned().unwrap_or(Value::Null))?;
    let summaries = tokio::task::spawn_blocking(move || sessions::save_session(session))
        .await
        .map_err(|err| anyhow::anyhow!("save session task failed: {err}"))??;
    Ok(vec![list_result(summaries)])
}

pub fn load_session(payload: &Value, active_ids: &HashSet<String>) -> Vec<Value> {
    let id = payload
        .get("sessionId")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    match sessions::load_session(id, active_ids) {
        Some(session) => {
            vec![json!({ "type": "sessions/loaded", "payload": { "session": session } })]
        }
        None => vec![],
    }
}

pub async fn delete_session(payload: &Value) -> Result<Vec<Value>> {
    let id = payload
        .get("sessionId")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let summaries = tokio::task::spawn_blocking(move || sessions::delete_session(&id))
        .await
        .map_err(|err| anyhow::anyhow!("delete session task failed: {err}"))??;
    Ok(vec![list_result(summaries)])
}

pub async fn mutate_session(
    kind: &str,
    payload: &Value,
    active_ids: &HashSet<String>,
) -> Result<Vec<Value>> {
    let id = payload
        .get("sessionId")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let title = payload
        .get("title")
        .and_then(|v| v.as_str())
        .map(ToOwned::to_owned);
    let rename = kind == "sessions/rename";
    let active_ids = active_ids.clone();
    let result = tokio::task::spawn_blocking(move || -> Result<Option<Vec<SessionSummary>>> {
        let Some(mut session) = sessions::load_session(&id, &active_ids) else {
            return Ok(None);
        };
        if rename {
            if let Some(title) = title {
                session.title = title;
            }
        } else {
            session.pinned = !session.pinned;
        }
        Ok(Some(sessions::save_session(session)?))
    })
    .await
    .map_err(|err| anyhow::anyhow!("mutate session task failed: {err}"))??;
    Ok(result.into_iter().map(list_result).collect())
}

pub async fn save_tabs(payload: Value) -> Result<Vec<Value>> {
    let mut tabs = payload.get("tabs").cloned().unwrap_or(json!([]));
    if let Some(items) = tabs.as_array_mut() {
        for tab in items {
            if let Some(obj) = tab.as_object_mut() {
                obj.insert("messages".into(), json!([]));
            }
        }
    }
    let active_id = payload
        .get("activeId")
        .and_then(|v| v.as_str())
        .map(ToOwned::to_owned);
    tokio::task::spawn_blocking(move || sessions::save_tabs(tabs, active_id))
        .await
        .map_err(|err| anyhow::anyhow!("save tabs task failed: {err}"))??;
    Ok(vec![])
}

fn list_result(sessions: Vec<SessionSummary>) -> Value {
    json!({
        "type": "sessions/listResult",
        "payload": { "sessions": sessions }
    })
}
