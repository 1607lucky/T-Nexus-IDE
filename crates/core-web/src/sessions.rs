use std::collections::HashSet;
use std::fs;
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};

use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::paths::tnexus_home;
use crate::session_sanitize::{hydrate_tabs_messages, sanitize_messages_value, sanitize_tabs_data};

const MAX_SESSIONS: usize = 200;

fn io_lock() -> &'static Mutex<()> {
    static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| Mutex::new(()))
}

fn next_tmp_seq() -> u64 {
    static SEQ: AtomicU64 = AtomicU64::new(0);
    SEQ.fetch_add(1, Ordering::Relaxed)
}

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
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        rename = "permissionMode"
    )]
    pub permission_mode: Option<String>,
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

fn summarize_sessions(mut sessions: Vec<SavedSession>) -> Vec<SessionSummary> {
    sessions.sort_by(|a, b| {
        b.pinned
            .cmp(&a.pinned)
            .then(b.updated_at.cmp(&a.updated_at))
    });
    sessions.into_iter().map(summary_of).collect()
}

pub fn list_summaries() -> Vec<SessionSummary> {
    let _guard = io_lock().lock();
    summarize_sessions(read_sessions())
}

pub fn save_session(session: SavedSession) -> Result<Vec<SessionSummary>> {
    let _guard = io_lock().lock();
    let sessions = save_session_in(&tnexus_home(), session)?;
    Ok(summarize_sessions(sessions))
}

fn save_session_in(dir: &Path, mut session: SavedSession) -> Result<Vec<SavedSession>> {
    let mut sessions: Vec<SavedSession> =
        read_json_in(dir, "web-sessions.json").unwrap_or_default();
    if let Some(existing) = sessions.iter().find(|item| item.id == session.id) {
        // Auto-save payloads do not carry user-pinned state or custom titles;
        // preserve them so sending a new message never silently unpins/renames.
        session.pinned = existing.pinned;
        if !existing.title.trim().is_empty() && existing.title != "Untitled chat" {
            session.title = existing.title.clone();
        }
        if existing.messages == session.messages && existing.title == session.title {
            session.updated_at = existing.updated_at;
        }
    }
    sessions.retain(|item| item.id != session.id);
    sessions.insert(0, session);
    sessions.truncate(MAX_SESSIONS);
    write_json_in(dir, "web-sessions.json", &sessions)?;
    Ok(sessions)
}

pub fn rename_session(id: &str, title: String) -> Result<Option<Vec<SessionSummary>>> {
    let _guard = io_lock().lock();
    let mut sessions = read_sessions();
    let Some(item) = sessions.iter_mut().find(|s| s.id == id) else {
        return Ok(None);
    };
    item.title = title;
    write_json("web-sessions.json", &sessions)?;
    Ok(Some(summarize_sessions(sessions)))
}

pub fn toggle_pin_session(id: &str) -> Result<Option<Vec<SessionSummary>>> {
    let _guard = io_lock().lock();
    let mut sessions = read_sessions();
    let Some(item) = sessions.iter_mut().find(|s| s.id == id) else {
        return Ok(None);
    };
    item.pinned = !item.pinned;
    write_json("web-sessions.json", &sessions)?;
    Ok(Some(summarize_sessions(sessions)))
}

pub fn load_session(id: &str, active_ids: &HashSet<String>) -> Option<SavedSession> {
    let _guard = io_lock().lock();
    read_sessions()
        .into_iter()
        .find(|item| item.id == id)
        .map(|mut item| {
            sanitize_messages_value(&mut item.messages, active_ids);
            item
        })
}

pub fn delete_session(id: &str) -> Result<Vec<SessionSummary>> {
    let _guard = io_lock().lock();
    let mut sessions = read_sessions();
    sessions.retain(|item| item.id != id);
    write_json("web-sessions.json", &sessions)?;
    Ok(summarize_sessions(sessions))
}

pub fn save_tabs(tabs: Value, active_id: Option<String>) -> Result<()> {
    let _guard = io_lock().lock();
    write_json(
        "web-tabs.json",
        &serde_json::json!({ "tabs": tabs, "activeId": active_id }),
    )
}

pub fn load_tabs(active_ids: &HashSet<String>) -> Value {
    let _guard = io_lock().lock();
    let mut data = read_json("web-tabs.json")
        .unwrap_or_else(|| serde_json::json!({ "tabs": [], "activeId": null }));
    let sessions = read_sessions();
    hydrate_tabs_messages(&mut data, &sessions);
    sanitize_tabs_data(&mut data, active_ids);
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
    if sanitize_tabs_data(&mut data, &HashSet::new()) {
        let _ = write_json_in(dir, "web-tabs.json", &data);
    }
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
            if sanitize_messages_value(msgs, &HashSet::new()) {
                changed = true;
            }
        }
    }
    if changed {
        let _ = write_json_in(dir, "web-sessions.json", &data);
    }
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
    let tmp = dir.join(format!(
        ".{name}.{}.{}.tmp",
        std::process::id(),
        next_tmp_seq()
    ));
    fs::write(&tmp, format!("{}\n", serde_json::to_string(value)?))
        .with_context(|| format!("write {name}"))?;
    fs::rename(&tmp, dir.join(name)).with_context(|| format!("replace {name}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use tempfile::tempdir;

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

    #[test]
    fn save_session_preserves_pinned_and_custom_title() {
        let dir = tempdir().expect("tempdir");
        write_json_in(
            dir.path(),
            "web-sessions.json",
            &vec![SavedSession {
                id: "s1".into(),
                title: "My Custom Title".into(),
                mode: "agent".into(),
                updated_at: 1,
                messages: json!([]),
                pinned: true,
                target: None,
                permission_mode: Some("auto".into()),
            }],
        )
        .expect("seed");

        save_session_in(
            dir.path(),
            SavedSession {
                id: "s1".into(),
                title: "auto-derived".into(),
                mode: "agent".into(),
                updated_at: 2,
                messages: json!([{ "id": "m1", "role": "user", "content": "hi" }]),
                pinned: false,
                target: None,
                permission_mode: Some("always".into()),
            },
        )
        .expect("save");

        let saved: Vec<SavedSession> = read_json_in(dir.path(), "web-sessions.json").expect("read");
        assert!(saved[0].pinned);
        assert_eq!(saved[0].title, "My Custom Title");
        assert_eq!(saved[0].permission_mode.as_deref(), Some("always"));
    }
}
