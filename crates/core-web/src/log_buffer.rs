use std::collections::VecDeque;
use std::io::{self, Write};
use std::sync::{Mutex, OnceLock};

const RING_CAPACITY: usize = 300;
const MAX_LINE_BYTES: usize = 2_048;

struct RingState {
    lines: VecDeque<String>,
    partial: String,
}

impl RingState {
    fn new() -> Self {
        Self {
            lines: VecDeque::with_capacity(RING_CAPACITY),
            partial: String::new(),
        }
    }

    fn push_bytes(&mut self, buf: &[u8]) {
        let text = String::from_utf8_lossy(buf);
        for chunk in text.split_inclusive('\n') {
            self.partial.push_str(chunk);
            if self.partial.ends_with('\n') {
                let line = self.partial.trim_end_matches(['\r', '\n']).to_string();
                self.partial.clear();
                self.push_line(line);
            } else if self.partial.len() > MAX_LINE_BYTES {
                let line = std::mem::take(&mut self.partial);
                self.push_line(line);
            }
        }
    }

    fn push_line(&mut self, line: String) {
        if line.is_empty() {
            return;
        }
        if self.lines.len() >= RING_CAPACITY {
            self.lines.pop_front();
        }
        self.lines.push_back(line);
    }
}

fn ring() -> &'static Mutex<RingState> {
    static RING: OnceLock<Mutex<RingState>> = OnceLock::new();
    RING.get_or_init(|| Mutex::new(RingState::new()))
}

/// `tracing` writer that forwards to `stderr` while keeping the last
/// `RING_CAPACITY` lines in memory so diagnostics export always has logs even
/// when `tnexus-web` was not started with `>> ~/.t-nexus/web.log`.
pub struct RingLogWriter;

pub fn make_writer() -> RingLogWriter {
    RingLogWriter
}

impl Write for RingLogWriter {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        if let Ok(mut state) = ring().lock() {
            state.push_bytes(buf);
        }
        io::stderr().write(buf)
    }

    fn flush(&mut self) -> io::Result<()> {
        io::stderr().flush()
    }
}

pub fn recent_lines(max_lines: usize) -> Vec<String> {
    let Ok(state) = ring().lock() else {
        return Vec::new();
    };
    let start = state.lines.len().saturating_sub(max_lines);
    state.lines.iter().skip(start).cloned().collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ring_state_splits_lines_and_caps_capacity() {
        let mut state = RingState::new();
        for i in 0..(RING_CAPACITY + 25) {
            state.push_bytes(format!("line {i}\n").as_bytes());
        }
        assert_eq!(state.lines.len(), RING_CAPACITY);
        assert_eq!(state.lines.front().map(String::as_str), Some("line 25"));
        assert_eq!(state.lines.back().map(String::as_str), Some("line 324"));
    }

    #[test]
    fn ring_state_handles_chunked_writes() {
        let mut state = RingState::new();
        state.push_bytes(b"hello ");
        state.push_bytes(b"world\nsecond\n");
        assert_eq!(state.lines.len(), 2);
        assert_eq!(state.lines[0], "hello world");
        assert_eq!(state.lines[1], "second");
    }
}
