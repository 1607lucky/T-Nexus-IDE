use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::chat::LlmConfig;

/// Params for `edit/inline` (Cmd+K)
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct InlineEditParams {
    pub file_path: String,
    pub language_id: String,
    pub prefix: String,
    pub selection: String,
    pub suffix: String,
    pub instruction: String,
    pub config: LlmConfig,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub request_id: Option<String>,
}

/// Result for `edit/inline`
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct InlineEditResult {
    pub replacement: String,
}

/// Params for `completion/inline` (Tab ghost text)
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct InlineCompletionParams {
    pub file_path: String,
    pub language_id: String,
    pub prefix: String,
    pub suffix: String,
    pub config: LlmConfig,
}

/// Result for `completion/inline`
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct InlineCompletionResult {
    pub completion: String,
    #[serde(default)]
    pub replace_to_eol: bool,
}
