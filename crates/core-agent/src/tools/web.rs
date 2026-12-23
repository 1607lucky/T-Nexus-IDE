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
        let tag_start = cursor[..pos].rfind('<').unwrap_or(pos);
        let after = &cursor[pos + marker.len()..];
        let tag_end = after.find('>').map(|i| pos + marker.len() + i + 1);
        let open_tag = tag_end.map(|end| &cursor[tag_start..end]).unwrap_or("");
        let block_end = after.find(marker).unwrap_or(after.len());
        let block = &after[..block_end];

        let href = extract_attr(open_tag, "href=\"").unwrap_or_default();
        let title = extract_tag_text(after).unwrap_or_default();
        let snippet = block
            .find("class=\"result__snippet\"")
            .and_then(|s_pos| extract_tag_text(&block[s_pos..]))
            .unwrap_or_default();

        if !title.is_empty() {
            let clean_url = unwrap_ddg_url(&decode_entities(&href));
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

fn unwrap_ddg_url(raw: &str) -> String {
    let trimmed = raw.trim();
    let normalized = if trimmed.starts_with("//") {
        format!("https:{trimmed}")
    } else {
        trimmed.to_string()
    };
    if let Ok(parsed) = reqwest::Url::parse(&normalized) {
        if let Some((_, target)) = parsed.query_pairs().find(|(k, _)| k == "uddg") {
            return target.into_owned();
        }
    }
    normalized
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

    #[test]
    fn handles_href_before_class_and_missing_snippet_without_bleed() {
        let sample = r#"
            <a href="https://first.example" class="result__a">First</a>
            <a href="https://second.example" class="result__a">Second</a>
            <a class="result__snippet">Second snippet only.</a>
        "#;
        let items = parse_ddg_results(sample);
        assert_eq!(items.len(), 2);
        assert!(items[0].contains("https://first.example"));
        assert!(!items[0].contains("Second snippet only."));
        assert!(items[1].contains("https://second.example"));
        assert!(items[1].contains("Second snippet only."));
    }
}
