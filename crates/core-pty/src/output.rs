//! Bounded head+tail output capture and formatting for workspace commands.
//!
//! Compiler errors, stack traces, and test failure summaries almost always appear
//! at the END of command output. Keeping both the head and a larger tail prevents
//! long build logs from hiding the actual error from the Agent.

use std::collections::VecDeque;

use crate::ansi;

pub const MAX_OUTPUT_CHARS: usize = 20_000;
const HEAD_CAPTURE_BYTES: usize = 24_576;
const TAIL_CAPTURE_BYTES: usize = 40_960;

#[derive(Default)]
pub struct BoundedCapture {
    head: Vec<u8>,
    tail: VecDeque<u8>,
    omitted_bytes: usize,
}

impl BoundedCapture {
    pub fn push(&mut self, bytes: &[u8]) {
        let mut slice = bytes;
        if self.head.len() < HEAD_CAPTURE_BYTES {
            let take = (HEAD_CAPTURE_BYTES - self.head.len()).min(slice.len());
            self.head.extend_from_slice(&slice[..take]);
            slice = &slice[take..];
        }
        if slice.is_empty() {
            return;
        }
        if slice.len() >= TAIL_CAPTURE_BYTES {
            self.omitted_bytes += self.tail.len() + (slice.len() - TAIL_CAPTURE_BYTES);
            self.tail.clear();
            self.tail.extend(&slice[slice.len() - TAIL_CAPTURE_BYTES..]);
            return;
        }
        let overflow = (self.tail.len() + slice.len()).saturating_sub(TAIL_CAPTURE_BYTES);
        if overflow > 0 {
            self.tail.drain(..overflow);
            self.omitted_bytes += overflow;
        }
        self.tail.extend(slice);
    }

    pub fn into_bytes(mut self) -> Vec<u8> {
        if self.omitted_bytes == 0 {
            self.head.extend(self.tail);
            return self.head;
        }
        let marker = format!(
            "\n... [{} bytes omitted from middle] ...\n",
            self.omitted_bytes
        );
        self.head.extend_from_slice(marker.as_bytes());
        self.head.extend(self.tail);
        self.head
    }
}

pub fn format_output(stdout_bytes: &[u8], stderr_bytes: &[u8]) -> String {
    let mut combined = String::new();
    let stdout = ansi::strip_ansi_codes(&String::from_utf8_lossy(stdout_bytes));
    let stderr = ansi::strip_ansi_codes(&String::from_utf8_lossy(stderr_bytes));
    if !stdout.is_empty() {
        combined.push_str(&stdout);
    }
    if !stderr.is_empty() {
        if !combined.is_empty() {
            combined.push('\n');
        }
        combined.push_str(&stderr);
    }
    truncate_head_tail(&combined, MAX_OUTPUT_CHARS)
}

pub fn truncate_head_tail(text: &str, max_chars: usize) -> String {
    let total = text.chars().count();
    if total <= max_chars {
        return text.to_string();
    }
    // Keep 1/3 head + 2/3 tail so compiler errors and test summaries stay intact.
    let head_len = max_chars / 3;
    let tail_len = max_chars.saturating_sub(head_len);
    let head: String = text.chars().take(head_len).collect();
    let tail: String = text.chars().skip(total - tail_len).collect();
    let omitted = total - head_len - tail_len;
    format!("{head}\n... [{omitted} chars truncated; showing head and tail] ...\n{tail}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bounded_capture_preserves_head_and_tail_errors() {
        let mut cap = BoundedCapture::default();
        cap.push(b"HEADER_START\n");
        let filler = vec![b'x'; 100_000];
        cap.push(&filler);
        cap.push(b"\nFINAL_ERROR: test_foo failed\n");
        let text = String::from_utf8_lossy(&cap.into_bytes()).to_string();
        assert!(text.starts_with("HEADER_START\n"));
        assert!(text.contains("bytes omitted from middle"));
        assert!(text.contains("FINAL_ERROR: test_foo failed"));
    }

    #[test]
    fn truncate_head_tail_keeps_error_at_end() {
        let big = format!("START\n{}\nERROR: boom at line 99", "a".repeat(30_000));
        let out = truncate_head_tail(&big, 300);
        assert!(out.starts_with("START\n"));
        assert!(out.contains("showing head and tail"));
        assert!(out.ends_with("ERROR: boom at line 99"));
    }
}
