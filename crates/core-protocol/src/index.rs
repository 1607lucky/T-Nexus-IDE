use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// Params for `index/build`
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct IndexBuildParams {
    pub workspace_root: String,
}

/// Result for `index/build` and `index/status`
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct IndexStats {
    pub workspace_root: String,
    pub total_files: usize,
    pub indexed_files: usize,
    pub skipped_files: usize,
    pub total_chunks: usize,
    #[ts(type = "number")]
    pub elapsed_ms: u128,
}

/// Params for `index/search`
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct IndexSearchParams {
    pub workspace_root: String,
    pub query: String,
    #[serde(default = "default_top_k")]
    pub top_k: usize,
}

fn default_top_k() -> usize {
    6
}

/// Indexed code snippet
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct CodeChunk {
    pub file_path: String,
    pub start_line: usize,
    pub end_line: usize,
    pub symbol_name: Option<String>,
    pub content: String,
}

/// Search hit with relevance score
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct SearchHit {
    pub chunk: CodeChunk,
    pub score: f32,
}

/// Result for `index/search`
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct IndexSearchResult {
    pub hits: Vec<SearchHit>,
}
