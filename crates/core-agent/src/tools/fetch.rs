use std::net::IpAddr;
use std::time::Duration;

use anyhow::{bail, Context, Result};
use futures_util::StreamExt;
use reqwest::{redirect, Client, Response, Url};
use serde_json::Value;
use tokio_util::sync::CancellationToken;

const MAX_FETCH_CHARS: usize = 24_000;
const MAX_FETCH_BYTES: usize = 2 * 1024 * 1024;
const MAX_REDIRECTS: usize = 5;

pub async fn web_fetch(args: &Value, cancel: CancellationToken) -> Result<String> {
    let raw_url = args.get("url").and_then(Value::as_str).unwrap_or("").trim();
    let parsed = Url::parse(raw_url).context("`url` must be a valid http(s) URL")?;

    let client = Client::builder()
        .timeout(Duration::from_secs(12))
        .redirect(redirect::Policy::none())
        .user_agent("T-Nexus-IDE/0.1")
        .build()?;
    let resp = fetch_with_safe_redirects(&client, parsed, &cancel).await?;
    let status = resp.status();
    let content_type = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .map(str::to_ascii_lowercase)
        .unwrap_or_default();
    if content_type.starts_with("image/")
        || content_type.starts_with("audio/")
        || content_type.starts_with("video/")
        || content_type.starts_with("application/octet-stream")
        || content_type.starts_with("application/zip")
        || content_type.starts_with("application/pdf")
    {
        bail!("web_fetch skipped non-text content-type: {content_type}");
    }
    let mut stream = resp.bytes_stream();
    let mut buf = Vec::new();
    while let Some(chunk) = tokio::select! {
        _ = cancel.cancelled() => bail!("Cancelled"),
        item = stream.next() => item,
    } {
        let bytes = chunk.context("web_fetch body failed")?;
        let room = MAX_FETCH_BYTES.saturating_sub(buf.len());
        buf.extend_from_slice(&bytes[..bytes.len().min(room)]);
        if buf.len() >= MAX_FETCH_BYTES {
            break;
        }
    }
    let body = String::from_utf8_lossy(&buf);
    let is_html = content_type.contains("text/html")
        || content_type.contains("application/xhtml")
        || (content_type.is_empty() && body.trim_start().starts_with('<'));
    let text = if is_html {
        html_to_markdown(&body)
    } else {
        body.into_owned()
    };
    Ok(format!("HTTP {status}\n{}", clip(&text)))
}

async fn fetch_with_safe_redirects(
    client: &Client,
    mut current: Url,
    cancel: &CancellationToken,
) -> Result<Response> {
    for _ in 0..=MAX_REDIRECTS {
        verify_resolved_ips(&current, cancel).await?;
        let resp = tokio::select! {
            _ = cancel.cancelled() => bail!("Cancelled"),
            res = client.get(current.clone()).send() => res.context("web_fetch request failed")?,
        };
        if !resp.status().is_redirection() {
            return Ok(resp);
        }
        let Some(loc) = resp
            .headers()
            .get(reqwest::header::LOCATION)
            .and_then(|v| v.to_str().ok())
        else {
            return Ok(resp);
        };
        current = current
            .join(loc)
            .context("web_fetch received invalid redirect URL")?;
    }
    bail!("web_fetch exceeded maximum redirects ({MAX_REDIRECTS})")
}

async fn verify_resolved_ips(url: &Url, cancel: &CancellationToken) -> Result<()> {
    validate_fetch_url(url)?;
    let Some(host) = url.host_str() else {
        bail!("`url` must include a host");
    };
    let bare = host.trim_matches(|c| c == '[' || c == ']');
    if bare.parse::<IpAddr>().is_ok() {
        return Ok(());
    }
    let port = url.port_or_known_default().unwrap_or(80);
    let addrs = tokio::select! {
        _ = cancel.cancelled() => bail!("Cancelled"),
        res = tokio::net::lookup_host((bare, port)) => res.context("web_fetch DNS lookup failed")?,
    };
    for addr in addrs {
        if is_blocked_ip(addr.ip()) {
            bail!(
                "web_fetch blocked host `{host}` resolving to private/loopback IP {}",
                addr.ip()
            );
        }
    }
    Ok(())
}

fn validate_fetch_url(url: &Url) -> Result<()> {
    if !matches!(url.scheme(), "http" | "https") {
        bail!("`url` must be an http(s) URL");
    }
    let Some(host) = url.host_str() else {
        bail!("`url` must include a host");
    };
    let lower = host
        .trim_matches(|c| c == '[' || c == ']')
        .to_ascii_lowercase();
    if lower == "localhost"
        || lower.ends_with(".localhost")
        || lower.ends_with(".local")
        || lower == "metadata.google.internal"
    {
        bail!("web_fetch blocked local or internal host: {host}");
    }
    if let Ok(ip) = lower.parse::<IpAddr>() {
        if is_blocked_ip(ip) {
            bail!("web_fetch blocked loopback/private/link-local IP: {host}");
        }
    }
    Ok(())
}

fn is_blocked_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            v4.is_loopback()
                || v4.is_private()
                || v4.is_link_local()
                || v4.is_unspecified()
                || v4.is_broadcast()
                || v4.octets()[0] == 100 && (v4.octets()[1] & 0b1100_0000) == 64
        }
        IpAddr::V6(v6) => {
            v6.is_loopback()
                || v6.is_unspecified()
                || (v6.segments()[0] & 0xfe00) == 0xfc00
                || (v6.segments()[0] & 0xffc0) == 0xfe80
                || v6
                    .to_ipv4_mapped()
                    .is_some_and(|v4| is_blocked_ip(IpAddr::V4(v4)))
        }
    }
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
    let total = text.chars().count();
    if total <= MAX_FETCH_CHARS {
        return text.to_string();
    }
    format!(
        "{}\n... [truncated at {MAX_FETCH_CHARS} of {total} chars]",
        text.chars().take(MAX_FETCH_CHARS).collect::<String>()
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blocks_loopback_private_and_metadata_urls() {
        for bad in [
            "http://127.0.0.1:3847/api/settings",
            "http://localhost:3847/api/fs/read",
            "http://[::1]:3847/api/settings",
            "http://0.0.0.0:3847/",
            "http://169.254.169.254/latest/meta-data/",
            "http://192.168.1.1/admin",
            "http://10.0.0.1/",
            "http://metadata.google.internal/",
            "file:///etc/passwd",
        ] {
            let parsed = Url::parse(bad).unwrap();
            assert!(
                validate_fetch_url(&parsed).is_err(),
                "expected block: {bad}"
            );
        }
    }

    #[test]
    fn allows_public_http_urls() {
        for ok in ["https://docs.rs/reqwest", "https://example.com/path?a=1"] {
            let parsed = Url::parse(ok).unwrap();
            assert!(validate_fetch_url(&parsed).is_ok(), "expected allow: {ok}");
        }
    }
}
