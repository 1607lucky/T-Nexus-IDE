use anyhow::{Context, Result};
use futures_util::StreamExt;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tnexus_protocol::{ChatMessage, LlmConfig, ToolCall};

#[derive(Debug, Serialize)]
struct OpenAiChatRequest<'a> {
    model: &'a str,
    messages: &'a [ChatMessage],
    stream: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    tools: Option<&'a [Value]>,
}

#[derive(Debug, Deserialize)]
struct OpenAiStreamChunk {
    choices: Vec<OpenAiChoice>,
}

#[derive(Debug, Deserialize)]
struct OpenAiChoice {
    delta: OpenAiDelta,
}

#[derive(Debug, Deserialize)]
struct OpenAiDelta {
    content: Option<String>,
}

#[derive(Debug, Deserialize)]
struct OpenAiFullResponse {
    choices: Vec<OpenAiFullChoice>,
}

#[derive(Debug, Deserialize)]
struct OpenAiFullChoice {
    message: OpenAiFullMessage,
}

#[derive(Debug, Deserialize)]
struct OpenAiFullMessage {
    #[serde(default)]
    content: Option<String>,
    #[serde(default)]
    tool_calls: Option<Vec<ToolCall>>,
}

#[derive(Debug, Clone)]
pub struct LlmToolResponse {
    pub content: String,
    pub tool_calls: Vec<ToolCall>,
}

/// OpenAI-compatible LLM client (works with OpenAI, DeepSeek, Ollama, vLLM, etc.)
pub struct LlmClient {
    http: Client,
}

impl Default for LlmClient {
    fn default() -> Self {
        Self::new()
    }
}

impl LlmClient {
    pub fn new() -> Self {
        Self {
            http: Client::new(),
        }
    }

    pub async fn stream_chat<F>(
        &self,
        config: &LlmConfig,
        messages: &[ChatMessage],
        mut on_delta: F,
    ) -> Result<()>
    where
        F: FnMut(String) + Send,
    {
        let endpoint = format!("{}/chat/completions", config.base_url.trim_end_matches('/'));

        let payload = OpenAiChatRequest {
            model: &config.model,
            messages,
            stream: true,
            tools: None,
        };

        let mut req = self.http.post(&endpoint).json(&payload);
        if !config.api_key.trim().is_empty() {
            req = req.bearer_auth(config.api_key.trim());
        }

        let resp = req
            .send()
            .await
            .with_context(|| format!("Failed to reach LLM endpoint: {endpoint}"))?;

        if !resp.status().is_success() {
            let status = resp.status();
            let body = resp.text().await.unwrap_or_default();
            anyhow::bail!("LLM request failed ({status}): {body}");
        }

        let mut stream = resp.bytes_stream();
        let mut buffer = String::new();

        while let Some(chunk) = stream.next().await {
            let bytes = chunk.context("Error reading LLM stream chunk")?;
            buffer.push_str(&String::from_utf8_lossy(&bytes));

            while let Some(newline_idx) = buffer.find('\n') {
                let line = buffer[..newline_idx].trim().to_string();
                buffer.drain(..=newline_idx);

                if line.is_empty() || !line.starts_with("data:") {
                    continue;
                }

                let data = line.trim_start_matches("data:").trim();
                if data == "[DONE]" {
                    return Ok(());
                }

                if let Ok(parsed) = serde_json::from_str::<OpenAiStreamChunk>(data) {
                    if let Some(choice) = parsed.choices.first() {
                        if let Some(content) = &choice.delta.content {
                            if !content.is_empty() {
                                on_delta(content.clone());
                            }
                        }
                    }
                }
            }
        }

        Ok(())
    }

    /// Non-streaming chat completion with OpenAI Tool Calling support for the Agent loop.
    pub async fn chat_with_tools(
        &self,
        config: &LlmConfig,
        messages: &[ChatMessage],
        tools: &[Value],
    ) -> Result<LlmToolResponse> {
        let endpoint = format!("{}/chat/completions", config.base_url.trim_end_matches('/'));

        let payload = OpenAiChatRequest {
            model: &config.model,
            messages,
            stream: false,
            tools: if tools.is_empty() { None } else { Some(tools) },
        };

        let mut req = self.http.post(&endpoint).json(&payload);
        if !config.api_key.trim().is_empty() {
            req = req.bearer_auth(config.api_key.trim());
        }

        let resp = req
            .send()
            .await
            .with_context(|| format!("Failed to reach LLM endpoint: {endpoint}"))?;

        if !resp.status().is_success() {
            let status = resp.status();
            let body = resp.text().await.unwrap_or_default();
            anyhow::bail!("LLM tool request failed ({status}): {body}");
        }

        let parsed: OpenAiFullResponse = resp
            .json()
            .await
            .context("Failed to deserialize LLM tool response")?;

        let first = parsed
            .choices
            .into_iter()
            .next()
            .context("LLM returned empty choices")?;

        Ok(LlmToolResponse {
            content: first.message.content.unwrap_or_default(),
            tool_calls: first.message.tool_calls.unwrap_or_default(),
        })
    }
}
