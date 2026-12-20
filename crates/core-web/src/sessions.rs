use std::fs;
use std::path::Path;

use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::paths::tnexus_home;

const MAX_SESSIONS: usize = 200;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SessionTarget {
    pub kind: String,
    pub name: String,
    pub path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SavedSession {
    pub id: String,
    pub title: String,
    pub mode: String,
    #[serde(rename = "updatedAt")]
    pub updated_at: u64,
    pub messages: Value,
    #[serde(default)]
    pub pinned: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target: Option<SessionTarget>,
}

#[derive(Debug, Serialize)]
pub struct SessionSummary {
    pub id: String,
    pub title: String,
    pub mode: String,
    #[serde(rename = "updatedAt")]
    pub updated_at: u64,
    #[serde(rename = "messageCount")]
    pub message_count: usize,
    pub pinned: bool,
    pub preview: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target: Option<SessionTarget>,
}

pub fn list_summaries() -> Vec<SessionSummary> {
    let mut sessions = read_sessions();
    sessions.sort_by(|a, b| {
        b.pinned
            .cmp(&a.pinned)
            .then(b.updated_at.cmp(&a.updated_at))
    });
    sessions.into_iter().map(summary_of).collect()
}

pub fn save_session(mut session: SavedSession) -> Result<Vec<SessionSummary>> {
    let mut sessions = read_sessions();
    if let Some(existing) = sessions.iter().find(|item| item.id == session.id) {
        if existing.messages == session.messages && existing.title == session.title {
            session.updated_at = existing.updated_at;
        }
    }
    sessions.retain(|item| item.id != session.id);
    sessions.insert(0, session);
    sessions.truncate(MAX_SESSIONS);
    write_json("web-sessions.json", &sessions)?;
    Ok(list_summaries())
}

pub fn load_session(id: &str) -> Option<SavedSession> {
    read_sessions()
        .into_iter()
        .find(|item| item.id == id)
        .map(|mut item| {
            sanitize_messages_value(&mut item.messages);
            item
        })
}

pub fn delete_session(id: &str) -> Result<Vec<SessionSummary>> {
    let mut sessions = read_sessions();
    sessions.retain(|item| item.id != id);
    write_json("web-sessions.json", &sessions)?;
    Ok(list_summaries())
}

pub fn save_tabs(tabs: Value, active_id: Option<String>) -> Result<()> {
    write_json(
        "web-tabs.json",
        &serde_json::json!({ "tabs": tabs, "activeId": active_id }),
    )
}

pub fn load_tabs() -> Value {
    let mut data = read_json("web-tabs.json")
        .unwrap_or_else(|| serde_json::json!({ "tabs": [], "activeId": null }));
    sanitize_tabs_data(&mut data);
    data
}

pub fn reset_inflight_tabs() {
    reset_inflight_state_in(&tnexus_home());
}

fn reset_inflight_state_in(dir: &Path) {
    reset_inflight_tabs_in(dir);
    reset_inflight_sessions_in(dir);
}

fn reset_inflight_tabs_in(dir: &Path) {
    let Some(mut data) = read_json_in::<Value>(dir, "web-tabs.json") else {
        return;
    };
    if sanitize_tabs_data(&mut data) {
        let _ = write_json_in(dir, "web-tabs.json", &data);
    }
}

fn sanitize_tabs_data(data: &mut Value) -> bool {
    let Some(tabs) = data.get_mut("tabs").and_then(Value::as_array_mut) else {
        return false;
    };
    let mut changed = false;
    for tab in tabs.iter_mut() {
        let Some(obj) = tab.as_object_mut() else {
            continue;
        };
        if obj.get("busy").and_then(Value::as_bool).unwrap_or(false)
            || obj.get("activeRequestId").is_some_and(|v| !v.is_null())
        {
            obj.insert("busy".into(), Value::Bool(false));
            obj.insert("activeRequestId".into(), Value::Null);
            changed = true;
        }
        if let Some(msgs) = obj.get_mut("messages") {
            if sanitize_messages_value(msgs) {
                changed = true;
            }
        }
    }
    changed
}

fn reset_inflight_sessions_in(dir: &Path) {
    let Some(mut data) = read_json_in::<Value>(dir, "web-sessions.json") else {
        return;
    };
    let Some(sessions) = data.as_array_mut() else {
        return;
    };
    let mut changed = false;
    for session in sessions.iter_mut() {
        if let Some(msgs) = session.get_mut("messages") {
            if sanitize_messages_value(msgs) {
                changed = true;
            }
        }
    }
    if changed {
        let _ = write_json_in(dir, "web-sessions.json", &data);
    }
}

fn sanitize_messages_value(messages: &mut Value) -> bool {
    let Some(msgs) = messages.as_array_mut() else {
        return false;
    };
    let mut changed = false;
    for msg in msgs.iter_mut() {
        if sanitize_interrupted_message(msg) {
            changed = true;
        }
    }
    changed
}

fn sanitize_interrupted_message(msg: &mut Value) -> bool {
    let Some(obj) = msg.as_object_mut() else {
        return false;
    };
    let mut changed = false;
    if obj
        .get("streaming")
        .and_then(Value::as_bool)
        .unwrap_or(false)
    {
        obj.insert("streaming".into(), Value::Bool(false));
        let finished = now_ms();
        obj.insert("finishedAt".into(), Value::from(finished));
        if let Some(started) = obj.get("startedAt").and_then(Value::as_u64) {
            obj.insert(
                "durationMs".into(),
                Value::from(finished.saturating_sub(started)),
            );
        }
        if obj.get("error").is_none() {
            obj.insert(
                "error".into(),
                Value::String("服务已重启，该轮对话已中断，可点击重试。".into()),
            );
        }
        changed = true;
    }
    if let Some(approvals) = obj.get_mut("approvals").and_then(Value::as_array_mut) {
        for apr in approvals.iter_mut() {
            if let Some(a) = apr.as_object_mut() {
                if a.get("decision").is_none() {
                    a.insert("decision".into(), Value::String("rejected".into()));
                    changed = true;
                }
            }
        }
    }
    changed
}

fn summary_of(session: SavedSession) -> SessionSummary {
    let message_count = session.messages.as_array().map(|a| a.len()).unwrap_or(0);
    let preview = session
        .messages
        .as_array()
        .and_then(|items| items.first())
        .and_then(|item| item.get("content"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .chars()
        .take(80)
        .collect();
    SessionSummary {
        id: session.id,
        title: session.title,
        mode: session.mode,
        updated_at: session.updated_at,
        message_count,
        pinned: session.pinned,
        preview,
        target: session.target,
    }
}

fn read_sessions() -> Vec<SavedSession> {
    read_json("web-sessions.json").unwrap_or_default()
}

fn read_json<T: for<'de> Deserialize<'de>>(name: &str) -> Option<T> {
    read_json_in(tnexus_home().as_path(), name)
}

fn read_json_in<T: for<'de> Deserialize<'de>>(dir: &Path, name: &str) -> Option<T> {
    let raw = fs::read_to_string(dir.join(name)).ok()?;
    serde_json::from_str(&raw).ok()
}

fn write_json<T: Serialize>(name: &str, value: &T) -> Result<()> {
    write_json_in(tnexus_home().as_path(), name, value)
}

fn write_json_in<T: Serialize>(dir: &Path, name: &str, value: &T) -> Result<()> {
    fs::create_dir_all(dir)?;
    let tmp = dir.join(format!(".{name}.tmp"));
    fs::write(&tmp, format!("{}\n", serde_json::to_string_pretty(value)?))
        .with_context(|| format!("write {name}"))?;
    fs::rename(&tmp, dir.join(name)).with_context(|| format!("replace {name}"))
}

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use tempfile::tempdir;

    #[test]
    fn sanitize_interrupted_message_marks_streaming_false_and_rejects_approvals() {
        let mut msg = json!({
            "id": "m1",
            "role": "assistant",
            "streaming": true,
            "startedAt": 1000,
            "approvals": [{ "approvalId": "a1" }, { "approvalId": "a2", "decision": "approved" }]
        });
        assert!(sanitize_interrupted_message(&mut msg));
        assert_eq!(msg["streaming"], Value::Bool(false));
        assert!(msg["finishedAt"].as_u64().is_some());
        assert!(msg["durationMs"].as_u64().is_some());
        assert_eq!(
            msg["approvals"][0]["decision"],
            Value::String("rejected".into())
        );
        assert_eq!(
            msg["approvals"][1]["decision"],
            Value::String("approved".into())
        );
        assert!(!sanitize_interrupted_message(&mut msg));
    }

    #[test]
    fn reset_inflight_state_cleans_tabs_and_saved_sessions() {
        let dir = tempdir().expect("tempdir");
        let stale_msg = json!({ "id": "m1", "role": "assistant", "streaming": true });
        write_json_in(
            dir.path(),
            "web-tabs.json",
            &json!({
                "tabs": [{ "id": "t1", "busy": true, "activeRequestId": "r1", "messages": [stale_msg] }],
                "activeId": "t1"
            }),
        )
        .expect("write tabs");
        write_json_in(
            dir.path(),
            "web-sessions.json",
            &json!([{ "id": "s1", "title": "t", "mode": "agent", "updatedAt": 1, "messages": [stale_msg] }]),
        )
        .expect("write sessions");

        reset_inflight_state_in(dir.path());

        let tabs: Value = read_json_in(dir.path(), "web-tabs.json").expect("tabs");
        assert_eq!(tabs["tabs"][0]["busy"], Value::Bool(false));
        assert_eq!(
            tabs["tabs"][0]["messages"][0]["streaming"],
            Value::Bool(false)
        );
        let sessions: Value = read_json_in(dir.path(), "web-sessions.json").expect("sessions");
        assert_eq!(sessions[0]["messages"][0]["streaming"], Value::Bool(false));
        assert!(sessions[0]["messages"][0]["error"].is_string());
    }
}
