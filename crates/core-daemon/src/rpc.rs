use serde::Serialize;
use tnexus_protocol::{RpcNotification, RpcResponse};
use tokio::sync::mpsc;

pub type Outbox = mpsc::UnboundedSender<String>;

pub fn send_json<T: Serialize>(tx: &Outbox, value: &T) {
    if let Ok(serialized) = serde_json::to_string(value) {
        let _ = tx.send(serialized);
    }
}

pub fn send_ok<T: Serialize>(tx: &Outbox, id: serde_json::Value, payload: &T) {
    match serde_json::to_value(payload) {
        Ok(val) => send_json(tx, &RpcResponse::ok(id, val)),
        Err(err) => send_err(tx, id, -32603, format!("Serialization error: {err}")),
    }
}

pub fn send_err(tx: &Outbox, id: serde_json::Value, code: i32, message: impl Into<String>) {
    send_json(tx, &RpcResponse::err(id, code, message));
}

pub fn send_notification<T: Serialize>(tx: &Outbox, method: &str, payload: &T) {
    if let Ok(val) = serde_json::to_value(payload) {
        send_json(tx, &RpcNotification::new(method, val));
    }
}
