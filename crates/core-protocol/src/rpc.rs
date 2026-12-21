use serde::{Deserialize, Serialize};
use serde_json::Value;
use ts_rs::TS;

pub const JSONRPC_VERSION: &str = "2.0";

/// Standard JSON-RPC 2.0 Request
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct RpcRequest {
    pub jsonrpc: String,
    #[ts(type = "unknown")]
    pub id: Value,
    pub method: String,
    #[serde(default)]
    #[ts(type = "unknown")]
    pub params: Value,
}

/// Standard JSON-RPC 2.0 Response
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct RpcResponse {
    pub jsonrpc: String,
    #[ts(type = "unknown")]
    pub id: Value,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "unknown")]
    pub result: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub error: Option<RpcError>,
}

impl RpcResponse {
    pub fn ok(id: Value, result: Value) -> Self {
        Self {
            jsonrpc: JSONRPC_VERSION.to_string(),
            id,
            result: Some(result),
            error: None,
        }
    }

    pub fn err(id: Value, code: i32, message: impl Into<String>) -> Self {
        Self {
            jsonrpc: JSONRPC_VERSION.to_string(),
            id,
            result: None,
            error: Some(RpcError {
                code,
                message: message.into(),
                data: None,
            }),
        }
    }
}

/// Standard JSON-RPC 2.0 Error
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct RpcError {
    pub code: i32,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "unknown")]
    pub data: Option<Value>,
}

/// Standard JSON-RPC 2.0 Notification (Server -> Client streaming events)
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct RpcNotification {
    pub jsonrpc: String,
    pub method: String,
    #[ts(type = "unknown")]
    pub params: Value,
}

impl RpcNotification {
    pub fn new(method: impl Into<String>, params: Value) -> Self {
        Self {
            jsonrpc: JSONRPC_VERSION.to_string(),
            method: method.into(),
            params,
        }
    }
}

/// Health check response
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct HealthStatus {
    pub name: String,
    pub version: String,
    pub status: String,
}

/// Accepted async request response (`chat/send`, `agent/run`)
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct AcceptedRequestResult {
    pub accepted: bool,
    pub request_id: String,
}

/// Params for `request/cancel`
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct RequestCancelParams {
    pub request_id: String,
}

/// Result for `request/cancel`
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct RequestCancelResult {
    pub request_id: String,
    pub cancelled: bool,
}

/// Result for `agent/activeRequests`: request ids still registered as cancellable.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct AgentActiveRequestsResult {
    pub request_ids: Vec<String>,
}

/// Payload for the host `agent/requestsDropped` notification: requests that the
/// host considered active but that vanished from the daemon registry after a
/// reconnect (their terminal events were lost in transit).
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct AgentRequestsDroppedPayload {
    pub request_ids: Vec<String>,
    pub reason: String,
}
