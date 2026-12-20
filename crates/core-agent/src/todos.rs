use std::sync::Mutex;

use serde_json::Value;
use tnexus_protocol::TodoItem;

/// In-memory todo list for the current Agent process.
#[derive(Default)]
pub struct TodoStore {
    items: Mutex<Vec<TodoItem>>,
}

impl TodoStore {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn list(&self) -> Vec<TodoItem> {
        self.items.lock().map(|g| g.clone()).unwrap_or_default()
    }

    pub fn write(&self, args: &Value) -> Vec<TodoItem> {
        let Some(arr) = args.get("items").and_then(Value::as_array) else {
            return self.list();
        };
        let mut next = Vec::new();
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
            let id = item
                .get("id")
                .and_then(Value::as_str)
                .map(str::to_string)
                .unwrap_or_else(|| format!("todo-{}", idx + 1));
            let status = item
                .get("status")
                .and_then(Value::as_str)
                .unwrap_or("pending")
                .to_string();
            next.push(TodoItem {
                id,
                content,
                status,
            });
            if next.len() >= 40 {
                break;
            }
        }
        if let Ok(mut guard) = self.items.lock() {
            *guard = next.clone();
        }
        next
    }
}
