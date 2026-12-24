use std::collections::BTreeMap;

use anyhow::{Context, Result};
use futures_util::StreamExt;
use serde::Deserialize;
use tnexus_protocol::{ToolCall, ToolCallFunction};
use tokio_util::sync::CancellationToken;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum StreamDelta {
    Text(String),
    Reasoning(String),
}

#[derive(Debug, Deserialize)]
struct ToolStreamChunk {
    #[serde(default)]
    choices: Vec<ToolStreamChoice>,
    #[serde(default)]
    usage: Option<StreamUsage>,
}

#[derive(Debug, Deserialize)]
struct StreamUsage {
    #[serde(default)]
    prompt_tokens: u32,
    #[serde(default)]
    completion_tokens: u32,
}

#[derive(Debug, Deserialize)]
struct ToolStreamChoice {
    #[serde(default)]
    delta: ToolStreamDelta,
    #[serde(default)]
    finish_reason: Option<String>,
}

#[derive(Debug, Default, Deserialize)]
struct ToolStreamDelta {
    #[serde(default)]
    content: Option<String>,
    #[serde(default)]
    reasoning_content: Option<String>,
    #[serde(default)]
    reasoning: Option<String>,
    #[serde(default)]
    tool_calls: Option<Vec<ToolCallDelta>>,
}

#[derive(Debug, Deserialize)]
struct ToolCallDelta {
    #[serde(default)]
    index: usize,
    #[serde(default)]
    id: Option<String>,
    #[serde(rename = "type", default)]
    call_type: Option<String>,
    #[serde(default)]
    function: Option<ToolCallFunctionDelta>,
}

#[derive(Debug, Deserialize)]
struct ToolCallFunctionDelta {
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    arguments: Option<String>,
}

/// Accumulates streamed OpenAI text, reasoning, and indexed tool_calls across SSE frames.
#[derive(Default)]
pub struct ToolStreamAccumulator {
    content: String,
    reasoning: String,
    calls: BTreeMap<usize, ToolCall>,
    usage: Option<(u32, u32)>,
    finish_reason: Option<String>,
    saw_done: bool,
}

#[derive(Debug, Default, Clone, Copy)]
pub struct DrainStatus {
    pub done: bool,
    pub progressed: bool,
    pub reasoning_chars: usize,
}

impl ToolStreamAccumulator {
    /// Decides whether a stream that ended without `[DONE]` is a failure.
    /// Partial output means the answer was truncated mid-flight and must be
    /// reported as an error so the agent loop emits `error` + `done` (the
    /// historical cause of sessions stuck "streaming"). A fully empty stream
    /// stays benign: some providers close without `[DONE]` on empty bodies.
    pub fn premature_eof_error(&self) -> Option<String> {
        if self.saw_done || self.finish_reason.is_some() {
            return None;
        }
        let tool_chars: usize = self
            .calls
            .values()
            .map(|c| c.function.name.chars().count() + c.function.arguments.chars().count())
            .sum();
        let partial = self.content.chars().count() + self.reasoning.chars().count() + tool_chars;
        (partial > 0 || !self.calls.is_empty()).then(|| {
            format!("LLM stream ended unexpectedly before [DONE] (partial {partial} chars)")
        })
    }

    pub fn drain_buffer<F>(&mut self, buffer: &mut String, on_delta: &mut F) -> DrainStatus
    where
        F: FnMut(StreamDelta),
    {
        let mut status = DrainStatus::default();
        while let Some(newline_idx) = buffer.find('\n') {
            let line = buffer[..newline_idx].trim().to_string();
            buffer.drain(..=newline_idx);

            if line.is_empty() || !line.starts_with("data:") {
                continue;
            }

            let data = line.trim_start_matches("data:").trim();
            if data == "[DONE]" {
                self.saw_done = true;
                status.done = true;
                status.progressed = true;
                return status;
            }

            if let Ok(parsed) = serde_json::from_str::<ToolStreamChunk>(data) {
                let (progressed, reasoning_chars) = self.apply_chunk(parsed, on_delta);
                status.progressed |= progressed;
                status.reasoning_chars = status.reasoning_chars.saturating_add(reasoning_chars);
            }
        }
        status
    }

    fn apply_chunk<F>(&mut self, chunk: ToolStreamChunk, on_delta: &mut F) -> (bool, usize)
    where
        F: FnMut(StreamDelta),
    {
        if let Some(u) = chunk.usage {
            if u.prompt_tokens > 0 || u.completion_tokens > 0 {
                self.usage = Some((u.prompt_tokens, u.completion_tokens));
            }
        }
        let Some(choice) = chunk.choices.into_iter().next() else {
            return (false, 0);
        };
        let mut progressed = false;
        let mut reasoning_chars = 0;

        if let Some(reasoning) = choice.delta.reasoning_content.or(choice.delta.reasoning) {
            if !reasoning.is_empty() {
                reasoning_chars = reasoning.chars().count();
                self.reasoning.push_str(&reasoning);
                on_delta(StreamDelta::Reasoning(reasoning));
                progressed = true;
            }
        }

        if let Some(text) = choice.delta.content {
            if !text.is_empty() {
                self.content.push_str(&text);
                on_delta(StreamDelta::Text(text));
                progressed = true;
            }
        }

        if let Some(reason) = choice.finish_reason.filter(|r| !r.is_empty()) {
            self.finish_reason = Some(reason);
        }

        if let Some(deltas) = choice.delta.tool_calls {
            for tc in deltas {
                if self.merge_tool_delta(tc) {
                    progressed = true;
                }
            }
        }
        (progressed, reasoning_chars)
    }

    fn merge_tool_delta(&mut self, delta: ToolCallDelta) -> bool {
        let mut added = false;
        let entry = self.calls.entry(delta.index).or_insert_with(|| ToolCall {
            id: format!("call_{}", delta.index),
            call_type: "function".to_string(),
            function: ToolCallFunction {
                name: String::new(),
                arguments: String::new(),
            },
        });

        if let Some(id) = delta.id {
            if !id.is_empty() {
                entry.id = id;
                added = true;
            }
        }
        if let Some(ct) = delta.call_type {
            if !ct.is_empty() {
                entry.call_type = ct;
            }
        }
        if let Some(func) = delta.function {
            if let Some(name) = func.name {
                if !name.is_empty() {
                    entry.function.name.push_str(&name);
                    added = true;
                }
            }
            if let Some(args) = func.arguments {
                if !args.is_empty() {
                    entry.function.arguments.push_str(&args);
                    added = true;
                }
            }
        }
        added
    }

    pub fn finish(self) -> ToolStreamResult {
        let tool_calls = self
            .calls
            .into_values()
            .filter(|tc| !tc.function.name.is_empty())
            .collect();
        ToolStreamResult {
            content: self.content,
            reasoning_content: self.reasoning,
            tool_calls,
            usage: self.usage,
            finish_reason: self.finish_reason,
        }
    }
}

pub struct ToolStreamResult {
    pub content: String,
    pub reasoning_content: String,
    pub tool_calls: Vec<ToolCall>,
    pub usage: Option<(u32, u32)>,
    pub finish_reason: Option<String>,
}

pub async fn consume_tool_sse_stream<F>(
    resp: reqwest::Response,
    cancel: &CancellationToken,
    mut on_delta: F,
) -> Result<ToolStreamResult>
where
    F: FnMut(StreamDelta) + Send,
{
    let mut stream = resp.bytes_stream();
    let mut buffer = String::new();
    let mut acc = ToolStreamAccumulator::default();
    let mut guard = crate::stream_guard::StreamGuard::new();

    loop {
        let wait = guard.next_timeout()?;
        let next_chunk = tokio::select! {
            _ = cancel.cancelled() => anyhow::bail!("Cancelled"),
            item = tokio::time::timeout(wait, stream.next()) => match item {
                Ok(item) => item,
                Err(_) => return Err(guard.timeout_error()),
            },
        };
        let Some(chunk) = next_chunk else {
            if let Some(message) = acc.premature_eof_error() {
                anyhow::bail!(message);
            }
            break;
        };
        let bytes = chunk.context("Error reading LLM tool stream chunk")?;
        buffer.push_str(&String::from_utf8_lossy(&bytes));
        let status = acc.drain_buffer(&mut buffer, &mut on_delta);
        if status.reasoning_chars > 0 {
            guard.note_reasoning_chars(status.reasoning_chars)?;
        } else if status.progressed {
            guard.note_progress();
        }
        if status.done {
            break;
        }
    }

    Ok(acc.finish())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accumulates_reasoning_text_and_chunked_tool_calls() {
        let mut acc = ToolStreamAccumulator::default();
        let mut deltas = Vec::new();
        let mut buf = String::from(
            "data: {\"choices\":[{\"delta\":{\"reasoning_content\":\"Checking file...\"}}]}\n\
             data: {\"choices\":[{\"delta\":{\"content\":\"Let me read it.\"}}]}\n\
             data: {\"choices\":[{\"delta\":{\"tool_calls\":[{\"index\":0,\"id\":\"call_abc\",\"type\":\"function\",\"function\":{\"name\":\"read_file\",\"arguments\":\"{\\\"path\\\":\"}}]}}]}\n\
             data: {\"choices\":[{\"delta\":{\"tool_calls\":[{\"index\":0,\"function\":{\"arguments\":\"\\\"Cargo.toml\\\"}\"}}]}}]}\n\
             data: [DONE]\n",
        );

        let status = acc.drain_buffer(&mut buf, &mut |d| deltas.push(d));
        assert!(status.done);
        assert!(status.progressed);
        assert_eq!(
            deltas,
            vec![
                StreamDelta::Reasoning("Checking file...".to_string()),
                StreamDelta::Text("Let me read it.".to_string()),
            ]
        );

        let result = acc.finish();
        assert_eq!(result.content, "Let me read it.");
        assert_eq!(result.reasoning_content, "Checking file...");
        assert_eq!(result.tool_calls.len(), 1);
        assert_eq!(result.tool_calls[0].id, "call_abc");
        assert_eq!(result.tool_calls[0].function.name, "read_file");
        assert_eq!(
            result.tool_calls[0].function.arguments,
            "{\"path\":\"Cargo.toml\"}"
        );
    }

    #[test]
    fn premature_eof_with_partial_output_is_an_error() {
        let mut acc = ToolStreamAccumulator::default();
        let mut buf = String::from(
            "data: {\"choices\":[{\"delta\":{\"reasoning_content\":\"half a thought\"}}]}\n",
        );
        assert!(!acc.drain_buffer(&mut buf, &mut |_| {}).done);
        let err = acc.premature_eof_error().expect("partial EOF must error");
        assert!(err.contains("before [DONE]"), "{err}");

        let mut tc_acc = ToolStreamAccumulator::default();
        let mut tc_buf = String::from(
            "data: {\"choices\":[{\"delta\":{\"tool_calls\":[{\"index\":0,\"id\":\"c1\",\"function\":{\"name\":\"edit_file\",\"arguments\":\"{\\\"path\\\":\"}}]}}]}\n",
        );
        assert!(!tc_acc.drain_buffer(&mut tc_buf, &mut |_| {}).done);
        assert!(
            tc_acc.premature_eof_error().is_some(),
            "truncated tool_calls without finish_reason must error"
        );
    }

    #[test]
    fn premature_eof_empty_stream_is_benign_and_done_stream_is_ok() {
        let acc = ToolStreamAccumulator::default();
        assert!(acc.premature_eof_error().is_none());

        let mut acc = ToolStreamAccumulator::default();
        let mut buf = String::from("data: [DONE]\n");
        assert!(acc.drain_buffer(&mut buf, &mut |_| {}).done);
        assert!(acc.premature_eof_error().is_none());

        let mut fin_acc = ToolStreamAccumulator::default();
        let mut fin_buf = String::from(
            "data: {\"choices\":[{\"delta\":{\"content\":\"done\"},\"finish_reason\":\"stop\"}]}\n",
        );
        assert!(!fin_acc.drain_buffer(&mut fin_buf, &mut |_| {}).done);
        assert!(
            fin_acc.premature_eof_error().is_none(),
            "completed stream with finish_reason should not require trailing [DONE]"
        );
    }

    #[test]
    fn captures_finish_reason_and_ignores_empty_tool_call_keepalives() {
        let mut acc = ToolStreamAccumulator::default();
        let mut keepalive = String::from(
            "data: {\"choices\":[{\"delta\":{\"tool_calls\":[{\"index\":0,\"function\":{\"arguments\":\"\"}}]}}]}\n",
        );
        let status = acc.drain_buffer(&mut keepalive, &mut |_| {});
        assert!(
            !status.progressed,
            "empty tool_calls delta must not count as progress"
        );

        let mut truncated = String::from(
            "data: {\"choices\":[{\"delta\":{\"content\":\"half\"},\"finish_reason\":\"length\"}]}\n\
             data: [DONE]\n",
        );
        let status = acc.drain_buffer(&mut truncated, &mut |_| {});
        assert!(status.done);
        assert!(status.progressed);
        let result = acc.finish();
        assert_eq!(result.finish_reason.as_deref(), Some("length"));
    }
}
