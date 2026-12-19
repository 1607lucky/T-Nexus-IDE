use std::time::Duration;

use anyhow::{bail, Context, Result};
use reqwest::Client;
use serde_json::Value;
use tokio_util::sync::CancellationToken;

const MAX_RESULTS: usize = 6;
const MAX_OUTPUT_CHARS: usize = 4_000;
const REQUEST_TIMEOUT: Duration = Duration::from_secs(10);

/// Performs a direct local web search via DuckDuckGo HTML endpoint (zero cloud backend).
pub async fn web_search(args: &Value, cancel: CancellationToken) -> Result<String> {
    let query = args
        .get("query")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim();
    if query.is_empty() {
        bail!("Missing required `query` parameter");
    }

    let client = Client::builder()
        .timeout(REQUEST_TIMEOUT)
        .user_agent("T-Nexus-IDE/0.1")
        .build()?;

    let req = client
        .get("https://html.duckduckgo.com/html/")
        .query(&[("q", query)]);

    let resp = tokio::select! {
        _ = cancel.cancelled() => bail!("Cancelled"),
        res = req.send() => res.context("Web search request failed")?,
    };
    if !resp.status().is_success() {
        bail!("Web search HTTP error: {}", resp.status());
    }

    let html = tokio::select! {
        _ = cancel.cancelled() => bail!("Cancelled"),
        text = resp.text() => text.context("Failed to read web search response")?,
    };

    let items = parse_ddg_results(&html);
    if items.is_empty() {
        return Ok(format!("No web search results found for `{query}`."));
    }
    let mut out = items.join("\n\n");
    if out.len() > MAX_OUTPUT_CHARS {
        let mut end = MAX_OUTPUT_CHARS;
        while !out.is_char_boundary(end) {
            end -= 1;
        }
        out.truncate(end);
        out.push_str("\n... [truncated]");
    }
    Ok(out)
}

fn parse_ddg_results(html: &str) -> Vec<String> {
    let mut results = Vec::new();
    let mut cursor = html;
    let marker = "class=\"result__a\"";

    while let Some(pos) = cursor.find(marker) {
        if results.len() >= MAX_RESULTS {
            break;
        }
        let after = &cursor[pos + marker.len()..];
        let href = extract_attr(after, "href=\"").unwrap_or_default();
        let title = extract_tag_text(after).unwrap_or_default();
        let snippet = after
            .find("class=\"result__snippet\"")
            .and_then(|s_pos| extract_tag_text(&after[s_pos..]))
            .unwrap_or_default();

        if !title.is_empty() {
            let clean_url = decode_entities(&href);
            let clean_title = decode_entities(&title);
            let clean_snip = decode_entities(&snippet);
            results.push(format!(
                "{}. {}\n   URL: {}\n   {}",
                results.len() + 1,
                clean_title,
                clean_url,
                clean_snip
            ));
        }
        cursor = after;
    }
    results
}

fn extract_attr(slice: &str, attr: &str) -> Option<String> {
    let start = slice.find(attr)? + attr.len();
    let end = slice[start..].find('"')?;
    Some(slice[start..start + end].to_string())
}

fn extract_tag_text(slice: &str) -> Option<String> {
    let open_end = slice.find('>')? + 1;
    let close_start = slice[open_end..].find("</a>")?;
    Some(strip_tags(&slice[open_end..open_end + close_start]))
}

fn strip_tags(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut in_tag = false;
    for ch in raw.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => out.push(ch),
            _ => {}
        }
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn decode_entities(s: &str) -> String {
    s.replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&#x27;", "'")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_duckduckgo_html_snippets() {
        let sample = r#"
            <a class="result__a" href="https://rust-lang.org">The <b>Rust</b> Language</a>
            <a class="result__snippet">Systems programming &amp; safety.</a>
        "#;
        let items = parse_ddg_results(sample);
        assert_eq!(items.len(), 1);
        assert!(items[0].contains("The Rust Language"));
        assert!(items[0].contains("https://rust-lang.org"));
        assert!(items[0].contains("Systems programming & safety."));
    }
}
