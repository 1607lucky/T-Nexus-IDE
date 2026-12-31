use std::collections::BTreeMap;

use anyhow::{Context, Result};
use futures_util::StreamExt;
use serde_json::Value;
use tnexus_protocol::{ToolCall, ToolCallFunction};
use tokio_util::sync::CancellationToken;

use crate::stream_tools::StreamDelta;

#[derive(Debug, Default)]
pub struct AnthropicStreamResult {
    pub content: String,
    pub reasoning_content: String,
    pub thinking_signature: Option<String>,
    pub tool_calls: Vec<ToolCall>,
    pub prompt_tokens: u32,
    pub completion_tokens: u32,
    pub finish_reason: Option<String>,
}

#[derive(Default)]
struct AnthropicStreamState {
    content: String,
    reasoning_content: String,
    thinking_signature: String,
    tools: BTreeMap<usize, (String, String, String)>,
    prompt_tokens: u32,
    completion_tokens: u32,
    finish_reason: Option<String>,
    saw_stop: bool,
}

pub async fn consume_anthropic_sse<F>(
    resp: reqwest::Response,
    cancel: &CancellationToken,
    on_delta: &mut F,
) -> Result<AnthropicStreamResult>
where
    F: FnMut(StreamDelta) + Send,
{
    let mut stream = resp.bytes_stream();
    let mut raw_buf = Vec::new();
    let mut buffer = String::new();
    let mut state = AnthropicStreamState::default();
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
        let Some(chunk_res) = next_chunk else {
            // Premature EOF without `message_stop`: partial output would be
            // silently accepted otherwise, leaving the agent mid-thought with
            // no terminal event. Fail so `error` + `done` reach the UI.
            if !state.saw_stop
                && (!state.content.is_empty()
                    || !state.reasoning_content.is_empty()
                    || !state.tools.is_empty())
            {
                anyhow::bail!("Anthropic stream ended unexpectedly before message_stop");
            }
            break;
        };
        let chunk = chunk_res.context("Error reading Anthropic SSE stream")?;
        crate::stream_guard::push_utf8_chunk(&mut raw_buf, &chunk, &mut buffer);

        while let Some(pos) = buffer.find('\n') {
            let line = buffer[..pos].trim().to_string();
            buffer.drain(..=pos);
            if let Some(data) = line.strip_prefix("data:") {
                let (progressed, reasoning_chars) =
                    apply_sse_json(data.trim(), &mut state, on_delta);
                if reasoning_chars > 0 {
                    guard.note_reasoning_chars(reasoning_chars)?;
                } else if progressed {
                    guard.note_progress();
                }
            }
        }
    }

    let tool_calls = state
        .tools
        .into_values()
        .map(|(id, name, arguments)| ToolCall {
            id,
            call_type: "function".to_string(),
            function: ToolCallFunction { name, arguments },
        })
        .collect();
    Ok(AnthropicStreamResult {
        content: state.content,
        reasoning_content: state.reasoning_content,
        thinking_signature: (!state.thinking_signature.is_empty())
            .then_some(state.thinking_signature),
        tool_calls,
        prompt_tokens: state.prompt_tokens,
        completion_tokens: state.completion_tokens,
        finish_reason: state.finish_reason,
    })
}

fn apply_message_start(val: &Value, state: &mut AnthropicStreamState) {
    let Some(usage) = val.get("message").and_then(|m| m.get("usage")) else {
        return;
    };
    let input = usage
        .get("input_tokens")
        .and_then(Value::as_u64)
        .unwrap_or(0);
    let cache_read = usage
        .get("cache_read_input_tokens")
        .and_then(Value::as_u64)
        .unwrap_or(0);
    let cache_create = usage
        .get("cache_creation_input_tokens")
        .and_then(Value::as_u64)
        .unwrap_or(0);
    state.prompt_tokens = (input + cache_read + cache_create).min(u64::from(u32::MAX)) as u32;
}

fn apply_message_delta(val: &Value, state: &mut AnthropicStreamState) {
    if let Some(stop) = val
        .get("delta")
        .and_then(|d| d.get("stop_reason"))
        .and_then(Value::as_str)
    {
        state.finish_reason = Some(if stop == "max_tokens" {
            "length".to_string()
        } else {
            stop.to_string()
        });
    }
    if let Some(out) = val
        .get("usage")
        .and_then(|u| u.get("output_tokens"))
        .and_then(Value::as_u64)
    {
        state.completion_tokens = out.min(u64::from(u32::MAX)) as u32;
    }
}

fn apply_sse_json<F: FnMut(StreamDelta)>(
    raw: &str,
    state: &mut AnthropicStreamState,
    on_delta: &mut F,
) -> (bool, usize) {
    let Ok(val) = serde_json::from_str::<Value>(raw) else {
        return (false, 0);
    };
    let ev_type = val.get("type").and_then(Value::as_str).unwrap_or("");
    let index = val.get("index").and_then(Value::as_u64).unwrap_or(0) as usize;

    if ev_type == "message_start" {
        apply_message_start(&val, state);
        return (true, 0);
    }
    if ev_type == "message_delta" {
        apply_message_delta(&val, state);
        return (true, 0);
    }
    if ev_type == "content_block_start" {
        if let Some(block) = val.get("content_block") {
            if block.get("type").and_then(Value::as_str) == Some("tool_use") {
                let id = block
                    .get("id")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string();
                let name = block
                    .get("name")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string();
                state.tools.insert(index, (id, name, String::new()));
                return (true, 0);
            }
        }
    } else if ev_type == "content_block_delta" {
        let Some(delta) = val.get("delta") else {
            return (false, 0);
        };
        match delta.get("type").and_then(Value::as_str).unwrap_or("") {
            "text_delta" => {
                if let Some(text) = delta.get("text").and_then(Value::as_str) {
                    if !text.is_empty() {
                        state.content.push_str(text);
                        on_delta(StreamDelta::Text(text.to_string()));
                        return (true, 0);
                    }
                }
            }
            "thinking_delta" => {
                if let Some(t) = delta.get("thinking").and_then(Value::as_str) {
                    if !t.is_empty() {
                        state.reasoning_content.push_str(t);
                        on_delta(StreamDelta::Reasoning(t.to_string()));
                        return (true, t.chars().count());
                    }
                }
            }
            "signature_delta" => {
                if let Some(sig) = delta.get("signature").and_then(Value::as_str) {
                    if !sig.is_empty() {
                        state.thinking_signature.push_str(sig);
                        return (true, 0);
                    }
                }
            }
            "input_json_delta" => {
                if let Some(part) = delta.get("partial_json").and_then(Value::as_str) {
                    if !part.is_empty() {
                        if let Some(entry) = state.tools.get_mut(&index) {
                            entry.2.push_str(part);
                            return (true, 0);
                        }
                    }
                }
            }
            _ => {}
        }
    } else if ev_type == "message_stop" {
        state.saw_stop = true;
        return (true, 0);
    }
    (false, 0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_anthropic_sse_text_thinking_and_tool_use() {
        let mut state = AnthropicStreamState::default();
        let mut deltas = Vec::new();
        apply_sse_json(
            r#"{"type":"message_start","message":{"usage":{"input_tokens":100,"cache_read_input_tokens":50,"cache_creation_input_tokens":10}}}"#,
            &mut state,
            &mut |d| deltas.push(d),
        );
        apply_sse_json(
            r#"{"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"plan..."}}"#,
            &mut state,
            &mut |d| deltas.push(d),
        );
        apply_sse_json(
            r#"{"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"Hello"}}"#,
            &mut state,
            &mut |d| deltas.push(d),
        );
        apply_sse_json(
            r#"{"type":"content_block_start","index":2,"content_block":{"type":"tool_use","id":"tu_1","name":"list_dir"}}"#,
            &mut state,
            &mut |d| deltas.push(d),
        );
        apply_sse_json(
            r#"{"type":"content_block_delta","index":2,"delta":{"type":"input_json_delta","partial_json":"{\"path\":\".\"}"}}"#,
            &mut state,
            &mut |d| deltas.push(d),
        );
        apply_sse_json(
            r#"{"type":"message_delta","delta":{"stop_reason":"max_tokens"},"usage":{"output_tokens":42}}"#,
            &mut state,
            &mut |d| deltas.push(d),
        );
        assert_eq!(state.content, "Hello");
        assert_eq!(state.reasoning_content, "plan...");
        assert_eq!(state.prompt_tokens, 160);
        assert_eq!(state.completion_tokens, 42);
        assert_eq!(state.finish_reason.as_deref(), Some("length"));
        assert_eq!(deltas.len(), 2);
        assert_eq!(state.tools.get(&2).unwrap().1, "list_dir");
        assert_eq!(state.tools.get(&2).unwrap().2, "{\"path\":\".\"}");
    }
}
