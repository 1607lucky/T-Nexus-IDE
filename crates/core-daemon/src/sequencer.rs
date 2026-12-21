//! Per-session monotonic sequence numbers for agent events.
//!
//! Every `agent/event` frame carries a `seq` that increases by one within a
//! session. The client tracks the last seen `seq`; if it observes a gap it
//! knows events were dropped (e.g. a lagged broadcast) and can resync from the
//! authoritative session snapshot instead of silently showing stale state.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

#[derive(Default)]
pub struct EventSequencer {
    next: Mutex<HashMap<String, u64>>,
}

impl EventSequencer {
    pub fn new() -> Arc<Self> {
        Arc::new(Self::default())
    }

    /// Returns the next sequence number for `session_id` (starting at 1).
    pub fn next(&self, session_id: &str) -> u64 {
        let mut map = match self.next.lock() {
            Ok(map) => map,
            Err(poisoned) => poisoned.into_inner(),
        };
        let entry = map.entry(session_id.to_string()).or_insert(0);
        *entry += 1;
        *entry
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sequences_increment_per_session() {
        let seq = EventSequencer::new();
        assert_eq!(seq.next("a"), 1);
        assert_eq!(seq.next("a"), 2);
        assert_eq!(seq.next("b"), 1);
        assert_eq!(seq.next("a"), 3);
    }
}
