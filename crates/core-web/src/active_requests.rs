use std::collections::HashSet;
use std::sync::Mutex;

use serde_json::Value;

#[derive(Default)]
pub struct ActiveRequests {
    ids: Mutex<HashSet<String>>,
}

impl ActiveRequests {
    pub fn mark_active(&self, request_id: &str) {
        if let Ok(mut set) = self.ids.lock() {
            set.insert(request_id.to_string());
        }
    }

    pub fn mark_done(&self, request_id: &str) {
        if let Ok(mut set) = self.ids.lock() {
            set.remove(request_id);
        }
    }

    pub fn clear(&self) {
        if let Ok(mut set) = self.ids.lock() {
            set.clear();
        }
    }

    pub fn snapshot(&self) -> HashSet<String> {
        self.ids.lock().map(|set| set.clone()).unwrap_or_default()
    }

    pub fn note_daemon_event(&self, method: &str, payload: &Value) {
        let done = match method {
            "agent/event" => {
                payload
                    .get("event")
                    .and_then(|e| e.get("kind"))
                    .and_then(Value::as_str)
                    == Some("done")
            }
            "chat/chunk" => payload
                .get("done")
                .and_then(Value::as_bool)
                .unwrap_or(false),
            _ => false,
        };
        if !done {
            return;
        }
        if let Some(id) = payload.get("request_id").and_then(Value::as_str) {
            self.mark_done(id);
        }
    }
}
