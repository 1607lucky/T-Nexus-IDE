use std::collections::BTreeMap;

use anyhow::{Context, Result};
use futures_util::StreamExt;
use serde_json::Value;
use tnexus_protocol::{ToolCall, ToolCallFunction};
use tokio_util::sync::CancellationToken;

use crate::stream_tools::StreamDelta;

#[derive(Default)]
struct AnthropicStreamState {
    content: String,
    tools: BTreeMap<usize, (String, String, String)>,
    saw_stop: bool,
}

pub async fn consume_anthropic_sse<F>(
    resp: reqwest::Response,
    cancel: &CancellationToken,
    on_delta: &mut F,
) -> Result<(String, Vec<ToolCall>)>
where
    F: FnMut(StreamDelta) + Send,
{
    let mut stream = resp.bytes_stream();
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
            if !state.saw_stop && (!state.content.is_empty() || !state.tools.is_empty()) {
                anyhow::bail!("Anthropic stream ended unexpectedly before message_stop");
            }
            break;
        };
        let chunk = chunk_res.context("Error reading Anthropic SSE stream")?;
        buffer.push_str(&String::from_utf8_lossy(&chunk));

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
    Ok((state.content, tool_calls))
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
                        on_delta(StreamDelta::Reasoning(t.to_string()));
                        return (true, t.chars().count());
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
        assert_eq!(state.content, "Hello");
        assert_eq!(deltas.len(), 2);
        assert_eq!(state.tools.get(&2).unwrap().1, "list_dir");
        assert_eq!(state.tools.get(&2).unwrap().2, "{\"path\":\".\"}");
    }
}
