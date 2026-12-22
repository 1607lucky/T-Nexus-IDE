use std::collections::{HashMap, HashSet};
use std::sync::Mutex;

use serde_json::Value;
use tnexus_protocol::TodoItem;

/// In-memory todo lists scoped per `session_id` so concurrent sessions never
/// overwrite each other's task progress.
#[derive(Default)]
pub struct TodoStore {
    by_session: Mutex<HashMap<String, Vec<TodoItem>>>,
}

impl TodoStore {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn list(&self, session_id: &str) -> Vec<TodoItem> {
        self.by_session
            .lock()
            .ok()
            .and_then(|g| g.get(session_id).cloned())
            .unwrap_or_default()
    }

    pub fn write(&self, session_id: &str, args: &Value) -> Vec<TodoItem> {
        let Some(arr) = args.get("items").and_then(Value::as_array) else {
            return self.list(session_id);
        };
        let mut next = Vec::new();
        let mut seen_ids = HashSet::new();
        for (idx, item) in arr.iter().enumerate() {
            let content = item
                .get("content")
                .and_then(Value::as_str)
                .unwrap_or("")
                .trim()
                .to_string();
            if content.is_empty() {
                continue;
            }
            let raw_id = item
                .get("id")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string)
                .unwrap_or_else(|| format!("todo-{}", idx + 1));
            let id = if seen_ids.insert(raw_id.clone()) {
                raw_id
            } else {
                let unique = format!("{raw_id}-{}", idx + 1);
                seen_ids.insert(unique.clone());
                unique
            };
            let status = normalize_status(item.get("status").and_then(Value::as_str)).to_string();
            next.push(TodoItem {
                id,
                content,
                status,
            });
            if next.len() >= 40 {
                break;
            }
        }
        if let Ok(mut guard) = self.by_session.lock() {
            guard.insert(session_id.to_string(), next.clone());
        }
        next
    }
}

fn normalize_status(raw: Option<&str>) -> &'static str {
    match raw
        .unwrap_or("pending")
        .trim()
        .to_ascii_lowercase()
        .as_str()
    {
        "completed" | "complete" | "done" | "finished" | "success" => "completed",
        "in_progress" | "in-progress" | "in progress" | "running" | "active" | "doing" => {
            "in_progress"
        }
        _ => "pending",
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn normalizes_status_aliases_and_deduplicates_ids() {
        let store = TodoStore::new();
        let items = store.write(
            "ses-1",
            &json!({
                "items": [
                    { "id": "1", "content": "A", "status": "done" },
                    { "id": "1", "content": "B", "status": "running" },
                    { "id": "", "content": "C", "status": "todo" }
                ]
            }),
        );
        assert_eq!(items.len(), 3);
        assert_eq!(items[0].status, "completed");
        assert_eq!(items[1].status, "in_progress");
        assert_ne!(items[0].id, items[1].id);
        assert_eq!(items[2].status, "pending");
        assert!(!items[2].id.is_empty());
    }

    #[test]
    fn isolates_todos_per_session() {
        let store = TodoStore::new();
        store.write("ses-a", &json!({ "items": [{ "content": "Task A" }] }));
        store.write("ses-b", &json!({ "items": [{ "content": "Task B" }] }));
        assert_eq!(store.list("ses-a")[0].content, "Task A");
        assert_eq!(store.list("ses-b")[0].content, "Task B");
    }
}
