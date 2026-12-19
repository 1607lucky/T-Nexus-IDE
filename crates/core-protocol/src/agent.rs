use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::chat::{ChatMessage, LlmConfig};

/// Params for `agent/run`
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct AgentRunParams {
    pub session_id: String,
    pub request_id: String,
    pub workspace_root: String,
    pub messages: Vec<ChatMessage>,
    pub config: LlmConfig,
    #[serde(default = "default_max_steps")]
    pub max_steps: usize,
}

fn default_max_steps() -> usize {
    12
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
