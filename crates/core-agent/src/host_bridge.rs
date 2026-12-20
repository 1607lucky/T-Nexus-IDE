use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use tokio::sync::oneshot;
use tokio_util::sync::CancellationToken;

/// Coordinates host UI actions (integrated terminal / browser) with extension replies.
#[derive(Default)]
pub struct HostRegistry {
    pending: Mutex<HashMap<String, oneshot::Sender<String>>>,
    seq: AtomicU64,
}

impl HostRegistry {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn next_id(&self, prefix: &str) -> String {
        let n = self.seq.fetch_add(1, Ordering::Relaxed) + 1;
        format!("{prefix}-{n}")
    }

    pub fn register(&self, id: &str) -> oneshot::Receiver<String> {
        let (tx, rx) = oneshot::channel();
        if let Ok(mut map) = self.pending.lock() {
            map.insert(id.to_string(), tx);
        }
        rx
    }

    pub fn resolve(&self, id: &str, output: String) -> bool {
        let sender = self.pending.lock().ok().and_then(|mut map| map.remove(id));
        if let Some(tx) = sender {
            let _ = tx.send(output);
            true
        } else {
            false
        }
    }

    pub async fn wait(
        &self,
        id: &str,
        rx: oneshot::Receiver<String>,
        timeout: Duration,
        cancel: &CancellationToken,
    ) -> Option<String> {
        let result = tokio::select! {
            _ = cancel.cancelled() => None,
            timed = tokio::time::timeout(timeout, rx) => timed.ok().and_then(|inner| inner.ok()),
        };
        if let Ok(mut map) = self.pending.lock() {
            map.remove(id);
        }
        result
    }
}

pub fn host_ui_enabled() -> bool {
    std::env::var("TNEXUS_HOST_UI").ok().as_deref() == Some("1")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn resolves_host_roundtrip() {
        let reg = HostRegistry::new();
        let id = reg.next_id("cmd");
        let rx = reg.register(&id);
        assert!(reg.resolve(&id, "ok".to_string()));
        assert_eq!(rx.await.unwrap(), "ok");
    }

    #[tokio::test]
    async fn host_wait_times_out() {
        let reg = HostRegistry::new();
        let id = reg.next_id("cmd");
        let rx = reg.register(&id);
        let cancel = CancellationToken::new();
        let got = reg.wait(&id, rx, Duration::from_millis(20), &cancel).await;
        assert!(got.is_none());
    }
}
