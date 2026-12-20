use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;

use tokio::sync::oneshot;
use tokio_util::sync::CancellationToken;

/// Coordinates `ask_question` tool waits with `agent/answer`.
#[derive(Default)]
pub struct QuestionRegistry {
    pending: Mutex<HashMap<String, oneshot::Sender<String>>>,
    seq: AtomicU64,
}

impl QuestionRegistry {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn next_id(&self) -> String {
        let n = self.seq.fetch_add(1, Ordering::Relaxed) + 1;
        format!("q-{n}")
    }

    pub fn register(&self, question_id: &str) -> oneshot::Receiver<String> {
        let (tx, rx) = oneshot::channel();
        if let Ok(mut map) = self.pending.lock() {
            map.insert(question_id.to_string(), tx);
        }
        rx
    }

    pub fn resolve(&self, question_id: &str, answer: String) -> bool {
        let sender = self
            .pending
            .lock()
            .ok()
            .and_then(|mut map| map.remove(question_id));
        if let Some(tx) = sender {
            let _ = tx.send(answer);
            true
        } else {
            false
        }
    }

    pub async fn wait(
        &self,
        question_id: &str,
        rx: oneshot::Receiver<String>,
        cancel: &CancellationToken,
    ) -> String {
        let answer = tokio::select! {
            _ = cancel.cancelled() => "Cancelled".to_string(),
            res = rx => res.unwrap_or_else(|_| "No answer".to_string()),
        };
        if let Ok(mut map) = self.pending.lock() {
            map.remove(question_id);
        }
        answer
    }
}
