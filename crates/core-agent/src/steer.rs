use std::collections::HashMap;
use std::sync::Mutex;

/// Holds follow-up messages injected while an Agent run is in flight.
#[derive(Default)]
pub struct SteerRegistry {
    pending: Mutex<HashMap<String, Vec<String>>>,
}

impl SteerRegistry {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn push(&self, request_id: &str, message: String) -> bool {
        if request_id.trim().is_empty() || message.trim().is_empty() {
            return false;
        }
        if let Ok(mut map) = self.pending.lock() {
            map.entry(request_id.to_string()).or_default().push(message);
            return true;
        }
        false
    }

    pub fn drain(&self, request_id: &str) -> Vec<String> {
        self.pending
            .lock()
            .ok()
            .and_then(|mut map| map.remove(request_id))
            .unwrap_or_default()
    }

    pub fn clear(&self, request_id: &str) {
        if let Ok(mut map) = self.pending.lock() {
            map.remove(request_id);
        }
    }
}
