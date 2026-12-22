use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use tokio_util::sync::CancellationToken;

/// Tracks active cancellable requests by `request_id`.
#[derive(Default)]
pub struct CancellationRegistry {
    tokens: Mutex<HashMap<String, (u64, CancellationToken)>>,
    next_gen: AtomicU64,
}

/// RAII guard that unregisters `request_id` when the request finishes or unwinds.
pub struct CancelGuard {
    registry: Arc<CancellationRegistry>,
    request_id: String,
    generation: u64,
    token: CancellationToken,
}

impl CancelGuard {
    pub fn token(&self) -> CancellationToken {
        self.token.clone()
    }
}

impl Drop for CancelGuard {
    fn drop(&mut self) {
        if let Ok(mut map) = self.registry.tokens.lock() {
            let is_same = map
                .get(&self.request_id)
                .is_some_and(|(gen_id, _)| *gen_id == self.generation);
            if is_same {
                map.remove(&self.request_id);
            }
        }
    }
}

impl CancellationRegistry {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn register(self: &Arc<Self>, request_id: String) -> CancelGuard {
        let token = CancellationToken::new();
        let generation = self.next_gen.fetch_add(1, Ordering::Relaxed) + 1;
        if let Ok(mut map) = self.tokens.lock() {
            if let Some((_, prev)) = map.insert(request_id.clone(), (generation, token.clone())) {
                prev.cancel();
            }
        }
        CancelGuard {
            registry: Arc::clone(self),
            request_id,
            generation,
            token,
        }
    }

    pub fn cancel(&self, request_id: &str) -> bool {
        let token = self
            .tokens
            .lock()
            .ok()
            .and_then(|mut map| map.remove(request_id).map(|(_, tok)| tok));
        if let Some(tok) = token {
            tok.cancel();
            true
        } else {
            false
        }
    }

    /// Snapshot of request ids that are still registered (i.e. still running
    /// from the daemon's point of view). Used by the host to reconcile state
    /// after a daemon reconnect.
    pub fn active_ids(&self) -> Vec<String> {
        self.tokens
            .lock()
            .map(|map| map.keys().cloned().collect())
            .unwrap_or_default()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn register_and_cancel_marks_token_cancelled() {
        let reg = Arc::new(CancellationRegistry::new());
        let guard = reg.register("req-1".to_string());
        let tok = guard.token();

        assert!(!tok.is_cancelled());
        assert!(reg.cancel("req-1"));
        assert!(tok.is_cancelled());
        assert!(!reg.cancel("req-1"));
    }

    #[test]
    fn guard_drop_unregisters_request() {
        let reg = Arc::new(CancellationRegistry::new());
        {
            let _guard = reg.register("req-2".to_string());
        }
        assert!(!reg.cancel("req-2"));
    }

    #[test]
    fn active_ids_lists_and_removes() {
        let reg = Arc::new(CancellationRegistry::new());
        let _guard = reg.register("req-a".to_string());
        let guard_b = reg.register("req-b".to_string());
        let mut ids = reg.active_ids();
        ids.sort();
        assert_eq!(ids, vec!["req-a".to_string(), "req-b".to_string()]);
        drop(guard_b);
        assert_eq!(reg.active_ids(), vec!["req-a".to_string()]);
    }

    #[test]
    fn re_registering_same_id_cancels_previous_token() {
        let reg = Arc::new(CancellationRegistry::new());
        let g1 = reg.register("req-3".to_string());
        let t1 = g1.token();
        let g2 = reg.register("req-3".to_string());
        let t2 = g2.token();

        assert!(t1.is_cancelled());
        assert!(!t2.is_cancelled());
        drop(g1);
        assert_eq!(reg.active_ids(), vec!["req-3".to_string()]);
        assert!(reg.cancel("req-3"));
        assert!(t2.is_cancelled());
    }
}
