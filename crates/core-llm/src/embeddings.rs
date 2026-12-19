use std::time::Duration;

use anyhow::{bail, Context, Result};
use reqwest::Client;
use serde::{Deserialize, Serialize};
use tnexus_protocol::LlmConfig;

use crate::openai_payload::client_for_config;

const EMBED_TIMEOUT: Duration = Duration::from_secs(8);

#[derive(Serialize)]
struct EmbeddingRequest<'a> {
    model: &'a str,
    input: &'a [String],
}

#[derive(Deserialize)]
struct EmbeddingResponse {
    data: Vec<EmbeddingItem>,
}

#[derive(Deserialize)]
struct EmbeddingItem {
    index: usize,
    embedding: Vec<f32>,
}

/// Calls an OpenAI-compatible `/embeddings` endpoint (OpenAI, OpenRouter, Ollama `/v1`, Gemini)
/// to produce dense semantic vectors for hybrid codebase search reranking.
pub async fn fetch_embeddings(
    base_http: &Client,
    config: &LlmConfig,
    texts: &[String],
) -> Result<Vec<Vec<f32>>> {
    let model = config
        .embedding_model
        .as_deref()
        .map(str::trim)
        .filter(|m| !m.is_empty())
        .context("No embedding model configured")?;
    let base_url = config.base_url.trim_end_matches('/');
    if base_url.is_empty() || texts.is_empty() {
        bail!("Embedding endpoint or input is empty");
    }

    let client = client_for_config(base_http, config)?;
    let url = format!("{base_url}/embeddings");
    let mut req = client
        .post(&url)
        .timeout(EMBED_TIMEOUT)
        .json(&EmbeddingRequest {
            model,
            input: texts,
        });
    if !config.api_key.is_empty() {
        req = req.bearer_auth(&config.api_key);
    }
    if let Some(headers) = &config.extra_headers {
        for (k, v) in headers {
            req = req.header(k, v);
        }
    }

    let resp = req
        .send()
        .await
        .with_context(|| format!("Embedding request failed: {url}"))?;
    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        bail!("Embedding API returned {status}: {body}");
    }

    let mut parsed: EmbeddingResponse = resp
        .json()
        .await
        .context("Failed to parse embedding API response")?;
    parsed.data.sort_by_key(|item| item.index);
    Ok(parsed.data.into_iter().map(|item| item.embedding).collect())
}
