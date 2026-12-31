use std::time::{Duration, Instant};

use anyhow::{bail, Result};

const DEFAULT_STREAM_TOTAL_TIMEOUT_SECS: u64 = 600;
const DEFAULT_MAX_REASONING_CHARS: usize = 160_000;

/// Guards an SSE stream against three stall modes that bypass per-chunk timeouts:
/// 1. Proxy keep-alive / empty SSE frames with zero semantic progress.
/// 2. Excessively slow or infinite streams (total wall-clock budget).
/// 3. Runaway reasoning loops that emit `reasoning_content` indefinitely.
pub struct StreamGuard {
    started_at: Instant,
    last_progress_at: Instant,
    idle_limit: Duration,
    total_limit: Duration,
    max_reasoning_chars: usize,
    reasoning_chars: usize,
}

impl StreamGuard {
    pub fn new() -> Self {
        Self::with_limits(
            crate::STREAM_IDLE_TIMEOUT,
            total_timeout_limit(),
            max_reasoning_limit(),
        )
    }

    pub fn with_limits(
        idle_limit: Duration,
        total_limit: Duration,
        max_reasoning_chars: usize,
    ) -> Self {
        let now = Instant::now();
        Self {
            started_at: now,
            last_progress_at: now,
            idle_limit,
            total_limit,
            max_reasoning_chars,
            reasoning_chars: 0,
        }
    }

    pub fn next_timeout(&self) -> Result<Duration> {
        let now = Instant::now();
        let elapsed_total = now.saturating_duration_since(self.started_at);
        if elapsed_total >= self.total_limit {
            bail!(
                "LLM stream exceeded total duration limit of {}s",
                self.total_limit.as_secs()
            );
        }
        let elapsed_idle = now.saturating_duration_since(self.last_progress_at);
        if elapsed_idle >= self.idle_limit {
            bail!(
                "LLM stream timed out after {}s without progress",
                self.idle_limit.as_secs()
            );
        }
        let rem_total = self.total_limit.saturating_sub(elapsed_total);
        let rem_idle = self.idle_limit.saturating_sub(elapsed_idle);
        Ok(rem_total.min(rem_idle).max(Duration::from_millis(1)))
    }

    pub fn timeout_error(&self) -> anyhow::Error {
        let now = Instant::now();
        if now.saturating_duration_since(self.started_at) >= self.total_limit {
            anyhow::anyhow!(
                "LLM stream exceeded total duration limit of {}s",
                self.total_limit.as_secs()
            )
        } else {
            anyhow::anyhow!(
                "LLM stream timed out after {}s without progress",
                self.idle_limit.as_secs()
            )
        }
    }

    pub fn note_progress(&mut self) {
        self.last_progress_at = Instant::now();
    }

    pub fn note_reasoning_chars(&mut self, added_chars: usize) -> Result<()> {
        if added_chars == 0 {
            return Ok(());
        }
        self.note_progress();
        self.reasoning_chars = self.reasoning_chars.saturating_add(added_chars);
        if self.reasoning_chars > self.max_reasoning_chars {
            bail!(
                "LLM reasoning exceeded safety limit ({} chars) without finishing",
                self.max_reasoning_chars
            );
        }
        Ok(())
    }
}

/// Appends raw network bytes to `pending` and flushes every complete leading
/// UTF-8 prefix into `out`, leaving 1-3 trailing incomplete bytes for the next chunk.
pub(crate) fn push_utf8_chunk(pending: &mut Vec<u8>, chunk: &[u8], out: &mut String) {
    pending.extend_from_slice(chunk);
    loop {
        match std::str::from_utf8(pending) {
            Ok(valid) => {
                out.push_str(valid);
                pending.clear();
                return;
            }
            Err(err) => {
                let valid_len = err.valid_up_to();
                if valid_len > 0 {
                    if let Ok(prefix) = std::str::from_utf8(&pending[..valid_len]) {
                        out.push_str(prefix);
                    }
                    pending.drain(..valid_len);
                }
                match err.error_len() {
                    Some(invalid_len) => {
                        out.push('\u{FFFD}');
                        pending.drain(..invalid_len);
                    }
                    None => return,
                }
            }
        }
    }
}

pub(crate) fn extract_delta_image_markdown(images: &[serde_json::Value]) -> Option<String> {
    let mut out = String::new();
    for item in images {
        let url = item
            .pointer("/image_url/url")
            .or_else(|| item.get("url"))
            .and_then(serde_json::Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty());
        if let Some(url) = url {
            out.push_str("\n\n![generated](");
            out.push_str(url);
            out.push_str(")\n");
        }
    }
    (!out.is_empty()).then_some(out)
}

fn total_timeout_limit() -> Duration {
    let secs = std::env::var("TNEXUS_LLM_STREAM_TIMEOUT_SECS")
        .ok()
        .and_then(|v| v.trim().parse::<u64>().ok())
        .filter(|secs| *secs > 0)
        .unwrap_or(DEFAULT_STREAM_TOTAL_TIMEOUT_SECS);
    Duration::from_secs(secs)
}

fn max_reasoning_limit() -> usize {
    std::env::var("TNEXUS_LLM_MAX_REASONING_CHARS")
        .ok()
        .and_then(|v| v.trim().parse::<usize>().ok())
        .filter(|n| *n > 0)
        .unwrap_or(DEFAULT_MAX_REASONING_CHARS)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_runaway_reasoning() {
        let mut guard =
            StreamGuard::with_limits(Duration::from_secs(10), Duration::from_secs(60), 100);
        guard.note_reasoning_chars(60).expect("under limit");
        let err = guard
            .note_reasoning_chars(41)
            .expect_err("over limit must fail");
        assert!(err.to_string().contains("reasoning exceeded"), "{err}");
    }

    #[test]
    fn enforces_total_duration_even_with_progress() {
        let mut guard =
            StreamGuard::with_limits(Duration::from_secs(10), Duration::from_millis(15), 1000);
        std::thread::sleep(Duration::from_millis(25));
        guard.note_progress();
        let err = guard
            .next_timeout()
            .expect_err("total duration must expire");
        assert!(err.to_string().contains("total duration"), "{err}");
    }

    #[test]
    fn enforces_no_progress_idle_timeout() {
        let guard =
            StreamGuard::with_limits(Duration::from_millis(15), Duration::from_secs(10), 1000);
        std::thread::sleep(Duration::from_millis(25));
        let err = guard.next_timeout().expect_err("idle limit must expire");
        assert!(err.to_string().contains("without progress"), "{err}");
    }

    #[test]
    fn extracts_delta_image_markdown_and_captures_finish_reason() {
        let md = extract_delta_image_markdown(&[serde_json::json!({
            "image_url": { "url": "data:image/png;base64,iVBORw0KGgo=" }
        })])
        .expect("markdown");
        assert!(md.contains("![generated](data:image/png;base64,iVBORw0KGgo=)"));

        let mut acc = crate::stream_tools::ToolStreamAccumulator::default();
        let mut keepalive = String::from(
            "data: {\"choices\":[{\"delta\":{\"tool_calls\":[{\"index\":0,\"function\":{\"arguments\":\"\"}}]}}]}\n",
        );
        assert!(!acc.drain_buffer(&mut keepalive, &mut |_| {}).progressed);
        let mut truncated = String::from(
            "data: {\"choices\":[{\"delta\":{\"content\":\"half\"},\"finish_reason\":\"length\"}]}\n\
             data: [DONE]\n",
        );
        let status = acc.drain_buffer(&mut truncated, &mut |_| {});
        assert!(status.done && status.progressed);
        assert_eq!(acc.finish().finish_reason.as_deref(), Some("length"));
    }

    #[test]
    fn push_utf8_chunk_preserves_multibyte_chars_across_split_chunks() {
        let text = "中文架构分析🚀完成";
        let bytes = text.as_bytes();
        let mut pending = Vec::new();
        let mut out = String::new();
        for b in bytes {
            push_utf8_chunk(&mut pending, &[*b], &mut out);
        }
        assert!(pending.is_empty());
        assert_eq!(out, text);
    }
}
