use std::sync::Arc;

use axum::body::Body;
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::State;
use axum::http::{header, HeaderMap, Request, StatusCode};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use tokio::sync::mpsc;
use tower_http::cors::{AllowOrigin, Any, CorsLayer};
use tracing::warn;

use crate::host::{handle_host_message, HostState};
use crate::http::App;

pub fn localhost_cors() -> CorsLayer {
    CorsLayer::new()
        .allow_origin(AllowOrigin::predicate(|origin, _| {
            origin.to_str().is_ok_and(is_localhost_origin)
        }))
        .allow_methods(Any)
        .allow_headers(Any)
}

/// Blocks DNS rebinding (`Host` not localhost) and cross-site CSRF (`Origin` not localhost).
pub async fn localhost_guard(req: Request<Body>, next: Next) -> Response {
    if let Some(host) = req.headers().get(header::HOST) {
        if !host.to_str().is_ok_and(is_localhost_host) {
            warn!("Rejected HTTP request with non-localhost Host header");
            return StatusCode::FORBIDDEN.into_response();
        }
    }
    if let Some(origin) = req.headers().get(header::ORIGIN) {
        if !origin.to_str().is_ok_and(is_localhost_origin) {
            warn!("Rejected HTTP request with non-localhost Origin header");
            return StatusCode::FORBIDDEN.into_response();
        }
    }
    next.run(req).await
}

pub fn is_localhost_host(host: &str) -> bool {
    let trimmed = host.trim();
    if let Some(after) = trimmed.strip_prefix("[::1]") {
        return after.is_empty() || after.strip_prefix(':').is_some_and(is_digits);
    }
    let name = match trimmed.split_once(':') {
        Some((h, port)) => {
            if !is_digits(port) {
                return false;
            }
            h
        }
        None => trimmed,
    };
    name.eq_ignore_ascii_case("localhost") || name == "127.0.0.1"
}

pub async fn host_ws(
    headers: HeaderMap,
    ws: WebSocketUpgrade,
    State(app): State<App>,
) -> impl IntoResponse {
    if let Some(origin) = headers.get(header::ORIGIN) {
        if !origin.to_str().is_ok_and(is_localhost_origin) {
            warn!("Rejected WebSocket upgrade from non-localhost origin");
            return StatusCode::FORBIDDEN.into_response();
        }
    }
    ws.on_upgrade(move |socket| handle_socket(socket, app))
        .into_response()
}

pub fn is_localhost_origin(origin: &str) -> bool {
    let Some(rest) = origin
        .strip_prefix("http://")
        .or_else(|| origin.strip_prefix("https://"))
    else {
        return false;
    };
    let host = if let Some(after) = rest.strip_prefix("[::1]") {
        return after.is_empty() || after.strip_prefix(':').is_some_and(is_digits);
    } else if let Some((h, port)) = rest.split_once(':') {
        if !is_digits(port) {
            return false;
        }
        h
    } else {
        rest
    };
    host == "localhost" || host == "127.0.0.1"
}

fn is_digits(s: &str) -> bool {
    !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit())
}

pub async fn handle_socket(socket: WebSocket, app: App) {
    let (mut sender, mut receiver) = socket.split();
    let mut events = app.host.events.subscribe();
    let (reply_tx, mut reply_rx) = mpsc::unbounded_channel::<String>();

    loop {
        tokio::select! {
            incoming = receiver.next() => {
                let text = match incoming {
                    Some(Ok(Message::Text(text))) => text,
                    Some(Ok(Message::Ping(_) | Message::Pong(_) | Message::Binary(_))) => continue,
                    _ => break,
                };
                let Ok(parsed) = serde_json::from_str::<Value>(&text) else {
                    continue;
                };
                let host = Arc::clone(&app.host);
                let tx = reply_tx.clone();
                tokio::spawn(async move {
                    dispatch_ws_message(host, parsed, tx).await;
                });
            }
            Some(reply) = reply_rx.recv() => {
                if sender.send(Message::Text(reply)).await.is_err() {
                    return;
                }
            }
            event = events.recv() => {
                match event {
                    Ok(event) => {
                        if sender.send(Message::Text(event.to_string())).await.is_err() {
                            return;
                        }
                    }
                    Err(tokio::sync::broadcast::error::RecvError::Lagged(dropped)) => {
                        warn!("websocket event stream lagged, dropped {dropped} events");
                        let resync = json!({
                            "type": "ui/resyncRequired",
                            "payload": { "dropped": dropped }
                        });
                        if sender.send(Message::Text(resync.to_string())).await.is_err() {
                            return;
                        }
                    }
                    Err(_) => return,
                }
            }
        }
    }
}

async fn dispatch_ws_message(
    host: Arc<HostState>,
    parsed: Value,
    tx: mpsc::UnboundedSender<String>,
) {
    let msg_type = parsed
        .get("type")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let req_id = parsed
        .get("payload")
        .and_then(|p| p.get("requestId"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let session_id = parsed
        .get("payload")
        .and_then(|p| p.get("sessionId"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();

    match handle_host_message(&host, parsed).await {
        Ok(replies) => {
            for reply in replies {
                let _ = tx.send(reply.to_string());
            }
        }
        Err(err) => {
            let msg = err.to_string();
            if msg_type == "agent/run" && !req_id.is_empty() {
                for event in [
                    json!({ "kind": "error", "message": msg }),
                    json!({ "kind": "done" }),
                ] {
                    let frame = json!({
                        "type": "agent/event",
                        "payload": {
                            "session_id": session_id,
                            "request_id": req_id,
                            "seq": 0,
                            "event": event,
                        }
                    });
                    let _ = tx.send(frame.to_string());
                }
            } else if msg_type == "chat/send" && !req_id.is_empty() {
                let frame = json!({
                    "type": "chat/chunk",
                    "payload": {
                        "session_id": session_id,
                        "request_id": req_id,
                        "delta": "",
                        "done": true,
                        "error": msg,
                    }
                });
                let _ = tx.send(frame.to_string());
            } else {
                let payload = json!({ "type": "ui/error", "payload": { "message": msg } });
                let _ = tx.send(payload.to_string());
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{is_localhost_host, is_localhost_origin};

    #[test]
    fn cors_allows_only_localhost_origins() {
        assert!(is_localhost_origin("http://127.0.0.1:3847"));
        assert!(is_localhost_origin("http://localhost:5173"));
        assert!(is_localhost_origin("http://localhost"));
        assert!(is_localhost_origin("http://[::1]:3847"));
        assert!(!is_localhost_origin("https://evil.com"));
        assert!(!is_localhost_origin("http://localhost.evil.com"));
        assert!(!is_localhost_origin("http://127.0.0.1.evil.com:3847"));
        assert!(!is_localhost_origin("null"));
    }

    #[test]
    fn host_guard_allows_only_localhost_hosts() {
        assert!(is_localhost_host("127.0.0.1:3847"));
        assert!(is_localhost_host("localhost:3847"));
        assert!(is_localhost_host("localhost"));
        assert!(is_localhost_host("[::1]:3847"));
        assert!(!is_localhost_host("evil.com:3847"));
        assert!(!is_localhost_host("127.0.0.1.nip.io:3847"));
        assert!(!is_localhost_host("localhost.evil.com"));
    }
}
