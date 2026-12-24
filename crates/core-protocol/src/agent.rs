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
    #[serde(default)]
    pub ask_only: bool,
    #[serde(default)]
    pub manual_mode: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub custom_prompt: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub pinned_skill: Option<String>,
    #[serde(default)]
    pub allow_commands: Vec<String>,
    #[serde(default)]
    pub deny_commands: Vec<String>,
    #[serde(default)]
    pub privacy_mode: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub permission_mode: Option<String>,
    /// Override for the model context window (tokens). Drives the context usage
    /// report and the auto-compact history budget; defaults to 128k.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub context_window_tokens: Option<u64>,
}

fn default_max_steps() -> usize {
    200
}

fn default_auto_run() -> bool {
    false
}

/// Streaming notification payload for `agent/event`
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum AgentEventKind {
    ToolCall {
        #[serde(default)]
        tool_call_id: String,
        tool_name: String,
        arguments: String,
    },
    ToolResult {
        #[serde(default)]
        tool_call_id: String,
        tool_name: String,
        success: bool,
        output: String,
    },
    ToolOutputDelta {
        tool_call_id: String,
        delta: String,
    },
    QuestionRequired {
        question_id: String,
        prompt: String,
        options: Vec<String>,
    },
    TodoUpdated {
        items: Vec<TodoItem>,
    },
    PlanReady {
        markdown: String,
    },
    Usage {
        prompt_tokens: u32,
        completion_tokens: u32,
    },
    StepLimit {
        max_steps: usize,
    },
    CheckpointCreated {
        checkpoint_id: String,
        summary: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        file_path: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        action: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        insertions: Option<u32>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        deletions: Option<u32>,
    },
    CommandApprovalRequired {
        approval_id: String,
        command: String,
        dangerous: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        tool_call_id: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        cwd: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        summary: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        preview: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        risk_reason: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        suggest_managed: Option<bool>,
    },
    DiagnosticsRequested {
        diag_id: String,
        file_path: String,
    },
    CommandExecuteRequested {
        command_id: String,
        command: String,
        cwd: String,
        timeout_secs: u64,
    },
    BrowserActionRequested {
        action_id: String,
        action: String,
        payload: String,
    },
    ReasoningDelta {
        delta: String,
    },
    TextDelta {
        delta: String,
    },
    SubagentStatus {
        name: String,
        detail: String,
    },
    /// Non-terminal progress signal (e.g. "compacting", "thinking") so the UI
    /// can show a phase instead of appearing frozen during silent work.
    Status {
        phase: String,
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
    /// Monotonic per-session sequence number for gap detection and resync.
    #[serde(default)]
    #[ts(type = "number")]
    pub seq: u64,
    pub event: AgentEventKind,
}

/// One todo item tracked by the Agent.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct TodoItem {
    pub id: String,
    pub content: String,
    pub status: String,
}

/// Params for `agent/steer`
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct AgentSteerParams {
    pub request_id: String,
    pub message: String,
}

/// Result for `agent/steer`
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct AgentSteerResult {
    pub request_id: String,
    pub accepted: bool,
}

/// Params for `agent/answer`
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct AgentAnswerParams {
    pub question_id: String,
    pub answer: String,
}

/// Result for `agent/answer`
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct AgentAnswerResult {
    pub question_id: String,
    pub resolved: bool,
}

/// Params for `chat/compact`
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct ChatCompactParams {
    pub messages: Vec<crate::chat::ChatMessage>,
    pub config: crate::chat::LlmConfig,
}

/// Result for `chat/compact`
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct ChatCompactResult {
    pub summary: String,
}

/// Params for `edit/apply`
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct EditApplyParams {
    pub workspace_root: String,
    pub file_path: String,
    pub snippet: String,
}

/// Result for `edit/apply`
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct EditApplyResult {
    pub file_path: String,
    pub applied: bool,
    pub diff_summary: String,
}

/// Params for `llm/probe`
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct LlmProbeParams {
    pub config: crate::chat::LlmConfig,
}

/// Result for `llm/probe`
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct LlmProbeResult {
    pub ok: bool,
    pub message: String,
}

/// Params for `agent/approve`
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct AgentApprovalParams {
    pub approval_id: String,
    pub approved: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub reason: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub managed_retry: Option<bool>,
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

/// Params for `context/report`
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct ContextReportParams {
    pub workspace_root: String,
    /// Model context window (tokens) override used for the usage report.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub context_window_tokens: Option<u64>,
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
