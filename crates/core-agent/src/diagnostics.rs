use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use tokio::sync::oneshot;
use tokio_util::sync::CancellationToken;

const DIAGNOSTICS_TIMEOUT: Duration = Duration::from_millis(1500);

/// Coordinates post-edit LSP diagnostics requests between `AgentRunner` and RPC `agent/diagnostics`.
#[derive(Default)]
pub struct DiagnosticsRegistry {
    pending: Mutex<HashMap<String, oneshot::Sender<String>>>,
    seq: AtomicU64,
}

impl DiagnosticsRegistry {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn next_id(&self) -> String {
        let n = self.seq.fetch_add(1, Ordering::Relaxed) + 1;
        format!("diag-{n}")
    }

    pub fn register(&self, diag_id: &str) -> oneshot::Receiver<String> {
        let (tx, rx) = oneshot::channel();
        if let Ok(mut map) = self.pending.lock() {
            map.insert(diag_id.to_string(), tx);
        }
        rx
    }

    pub fn resolve(&self, diag_id: &str, diagnostics: String) -> bool {
        let sender = self
            .pending
            .lock()
            .ok()
            .and_then(|mut map| map.remove(diag_id));
        if let Some(tx) = sender {
            let _ = tx.send(diagnostics);
            true
        } else {
            false
        }
    }

    /// Emits `DiagnosticsRequested` and awaits extension LSP diagnostics (bounded by timeout/cancel).
    pub async fn request_file_diagnostics<F>(
        &self,
        file_path: &str,
        cancel: &CancellationToken,
        emit: &mut F,
    ) -> Option<String>
    where
        F: FnMut(tnexus_protocol::AgentEventKind),
    {
        let diag_id = self.next_id();
        let rx = self.register(&diag_id);
        emit(tnexus_protocol::AgentEventKind::DiagnosticsRequested {
            diag_id: diag_id.clone(),
            file_path: file_path.to_string(),
        });

        let result = tokio::select! {
            _ = cancel.cancelled() => None,
            timed = tokio::time::timeout(DIAGNOSTICS_TIMEOUT, rx) => {
                timed.ok().and_then(|inner| inner.ok())
            }
        };

        if let Ok(mut map) = self.pending.lock() {
            map.remove(&diag_id);
        }

        result.and_then(|text| {
            let trimmed = text.trim();
            if trimmed.is_empty() {
                None
            } else {
                Some(trimmed.to_string())
            }
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn resolves_diagnostics_roundtrip() {
        let reg = DiagnosticsRegistry::new();
        let id = reg.next_id();
        let rx = reg.register(&id);
        assert!(reg.resolve(&id, "src/lib.rs:10: [Error] mismatched types".to_string()));
        assert!(!reg.resolve(&id, String::new()));
        let got = rx.await.unwrap();
        assert!(got.contains("mismatched types"));
    }

    #[tokio::test]
    async fn cancelled_diagnostics_returns_none_immediately() {
        let reg = DiagnosticsRegistry::new();
        let cancel = CancellationToken::new();
        cancel.cancel();
        let mut emitted = Vec::new();
        let res = reg
            .request_file_diagnostics("src/main.rs", &cancel, &mut |ev| emitted.push(ev))
            .await;
        assert!(res.is_none());
        assert_eq!(emitted.len(), 1);
    }
}
