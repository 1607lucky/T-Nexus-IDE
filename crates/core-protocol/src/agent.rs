use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::chat::{ChatMessage, LlmConfig};

/// Params for `agent/run`
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct AgentRunParams {
    pub session_id: String,
    pub request_id: String,
    pub workspace_root: String,
    #[serde(default)]
    pub workspace_roots: Vec<String>,
    pub messages: Vec<ChatMessage>,
    pub config: LlmConfig,
    #[serde(default = "default_max_steps")]
    pub max_steps: usize,
    #[serde(default)]
    pub plan_only: bool,
    #[serde(default)]
    pub debug_mode: bool,
    #[serde(default = "default_auto_run")]
    pub auto_run: bool,
}

fn default_max_steps() -> usize {
    12
}

fn default_auto_run() -> bool {
    true
}

/// Streaming notification payload for `agent/event`
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum AgentEventKind {
    ToolCall {
        tool_name: String,
        arguments: String,
    },
    ToolResult {
        tool_name: String,
        success: bool,
        output: String,
    },
    CheckpointCreated {
        checkpoint_id: String,
        summary: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        file_path: Option<String>,
    },
    CommandApprovalRequired {
        approval_id: String,
        command: String,
        dangerous: bool,
    },
    DiagnosticsRequested {
        diag_id: String,
        file_path: String,
    },
    ReasoningDelta {
        delta: String,
    },
    TextDelta {
        delta: String,
    },
    Done,
    Error {
        message: String,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct AgentEvent {
    pub session_id: String,
    pub request_id: String,
    pub event: AgentEventKind,
}

/// Params for `agent/approve`
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct AgentApprovalParams {
    pub approval_id: String,
    pub approved: bool,
}

/// Result for `agent/approve`
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct AgentApprovalResult {
    pub approval_id: String,
    pub resolved: bool,
}

/// Params for `agent/diagnostics`
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct AgentDiagnosticsParams {
    pub diag_id: String,
    pub diagnostics: String,
}

/// Result for `agent/diagnostics`
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct AgentDiagnosticsResult {
    pub diag_id: String,
    pub resolved: bool,
}

/// Params for `checkpoint/list`
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct CheckpointListParams {
    pub workspace_root: String,
}

/// Params for `checkpoint/restore`
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct CheckpointRestoreParams {
    pub workspace_root: String,
    pub checkpoint_id: String,
}

/// Result for `checkpoint/restore`
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct CheckpointRestoreResult {
    pub checkpoint_id: String,
    pub restored_files: Vec<String>,
}

/// Params for `checkpoint/original`
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct CheckpointOriginalParams {
    pub workspace_root: String,
    pub checkpoint_id: String,
    pub file_path: String,
}

/// Result for `checkpoint/original`
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct CheckpointOriginalResult {
    pub existed: bool,
    pub content: String,
}

/// Checkpoint metadata returned to the client
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct CheckpointSummary {
    pub id: String,
    pub session_id: String,
    pub summary: String,
    pub files: Vec<String>,
    #[ts(type = "number")]
    pub created_at_ms: u64,
}

/// Params for `mcp/status`
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct McpStatusParams {
    pub workspace_root: String,
}

/// Live status of a configured MCP server
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct McpServerStatus {
    pub name: String,
    pub transport: String,
    pub disabled: bool,
    pub connected: bool,
    pub tool_count: usize,
    pub tools: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub error: Option<String>,
}

/// Result for `mcp/status`
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct McpStatusResult {
    pub servers: Vec<McpServerStatus>,
}
