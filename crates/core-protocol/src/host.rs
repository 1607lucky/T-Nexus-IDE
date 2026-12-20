use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::chat::{ChatMessage, LlmConfig};

/// Streaming notification payload for `edit/inline_chunk`
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct InlineEditChunkEvent {
    pub request_id: String,
    pub delta: String,
    pub done: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub replacement: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub error: Option<String>,
}

/// Params for `agent/commandResult`
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct AgentCommandResultParams {
    pub command_id: String,
    pub exit_code: i32,
    pub output: String,
}

/// Result for `agent/commandResult`
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct AgentCommandResult {
    pub command_id: String,
    pub resolved: bool,
}

/// Params for `agent/browserResult`
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct AgentBrowserResultParams {
    pub action_id: String,
    pub output: String,
}

/// Result for `agent/browserResult`
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct AgentBrowserResult {
    pub action_id: String,
    pub resolved: bool,
}

/// Params for `memory/extract`
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct MemoryExtractParams {
    pub messages: Vec<ChatMessage>,
    pub config: LlmConfig,
}

/// Result for `memory/extract`
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct MemoryExtractResult {
    pub facts: Vec<String>,
}
