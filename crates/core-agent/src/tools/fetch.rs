use std::time::Duration;

use anyhow::{bail, Context, Result};
use reqwest::Client;
use serde_json::Value;
use tokio_util::sync::CancellationToken;

const MAX_FETCH_CHARS: usize = 12_000;

pub async fn web_fetch(args: &Value, cancel: CancellationToken) -> Result<String> {
    let url = args.get("url").and_then(Value::as_str).unwrap_or("").trim();
    if url.is_empty() || !(url.starts_with("http://") || url.starts_with("https://")) {
        bail!("`url` must be an http(s) URL");
    }
    let client = Client::builder()
        .timeout(Duration::from_secs(12))
        .user_agent("T-Nexus-IDE/0.1")
        .build()?;
    let resp = tokio::select! {
        _ = cancel.cancelled() => bail!("Cancelled"),
        res = client.get(url).send() => res.context("web_fetch request failed")?,
    };
    let status = resp.status();
    let body = tokio::select! {
        _ = cancel.cancelled() => bail!("Cancelled"),
        text = resp.text() => text.context("web_fetch body failed")?,
    };
    let text = html_to_markdown(&body);
    Ok(format!("HTTP {status}\n{}", clip(&text)))
}

fn html_to_markdown(raw: &str) -> String {
    let converter = htmd::HtmlToMarkdown::builder()
        .skip_tags(vec!["script", "style", "noscript", "svg", "iframe"])
        .build();
    converter
        .convert(raw)
        .unwrap_or_else(|_| raw.to_string())
        .lines()
        .map(str::trim_end)
        .filter(|line| !line.trim().is_empty())
        .collect::<Vec<_>>()
        .join("\n")
}

fn clip(text: &str) -> String {
    if text.chars().count() <= MAX_FETCH_CHARS {
        return text.to_string();
    }
    text.chars().take(MAX_FETCH_CHARS).collect::<String>() + "\n... [truncated]"
}
