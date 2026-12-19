pub mod explore;
pub mod fs;
pub mod subagent;
pub mod system;
pub mod web;

use anyhow::{bail, Result};
use serde_json::{json, Value};
use std::path::PathBuf;
use tnexus_protocol::AgentEventKind;
use tokio_util::sync::CancellationToken;

pub async fn execute_tool<F>(
    roots: &[PathBuf],
    session_id: &str,
    tool_name: &str,
    args: &Value,
    cancel: CancellationToken,
    emit: &mut F,
) -> Result<String>
where
    F: FnMut(AgentEventKind),
{
    match tool_name {
        "search_codebase" => system::search_codebase(roots, args).await,
        "list_dir" => explore::list_dir(roots, args),
        "grep_search" => explore::grep_search(roots, args).await,
        "web_search" => web::web_search(args, cancel).await,
        "read_file" => fs::read_file(roots, args),
        "edit_file" => fs::edit_file(roots, session_id, args, emit),
        "write_file" => fs::write_file(roots, session_id, args, emit),
        "run_command" => system::run_command(&roots[0], args, cancel).await,
        other => bail!("Unknown tool: {other}"),
    }
}

pub fn tool_definitions() -> Vec<Value> {
    let mut defs = read_only_tool_definitions();
    defs.extend(write_tool_definitions());
    defs
}

pub fn read_only_tool_definitions() -> Vec<Value> {
    vec![
        json!({
            "type": "function",
            "function": {
                "name": "search_codebase",
                "description": "Search indexed code chunks in the local workspace using BM25.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "query": { "type": "string", "description": "Search query (symbols, filenames, or keywords)" },
                        "top_k": { "type": "integer", "description": "Max results (default 6)" }
                    },
                    "required": ["query"]
                }
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": "list_dir",
                "description": "List files and subdirectories in a workspace-relative directory.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "path": { "type": "string", "description": "Relative directory path (default '.')" }
                    }
                }
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": "grep_search",
                "description": "Search exact text across workspace files, returning file:line matches.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "query": { "type": "string", "description": "Text to search for" },
                        "path": { "type": "string", "description": "Optional relative subdirectory to scope search" },
                        "case_sensitive": { "type": "boolean", "description": "Case-sensitive match (default false)" }
                    },
                    "required": ["query"]
                }
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": "web_search",
                "description": "Search the live web for up-to-date documentation, APIs, or error solutions.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "query": { "type": "string", "description": "Web search query" }
                    },
                    "required": ["query"]
                }
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": "read_file",
                "description": "Read a file relative to the workspace root with line numbers.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "path": { "type": "string", "description": "Relative file path" },
                        "start_line": { "type": "integer", "description": "1-based start line" },
                        "end_line": { "type": "integer", "description": "1-based inclusive end line" }
                    },
                    "required": ["path"]
                }
            }
        }),
    ]
}

fn write_tool_definitions() -> Vec<Value> {
    vec![
        json!({
            "type": "function",
            "function": {
                "name": "edit_file",
                "description": "Edit an existing file using Fast Apply search/replace. Automatically creates a rollback checkpoint.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "path": { "type": "string", "description": "Relative file path" },
                        "search": { "type": "string", "description": "Exact existing snippet to locate" },
                        "replace": { "type": "string", "description": "Replacement snippet" }
                    },
                    "required": ["path", "search", "replace"]
                }
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": "write_file",
                "description": "Create or overwrite a file relative to the workspace root. Automatically creates a rollback checkpoint.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "path": { "type": "string", "description": "Relative file path" },
                        "content": { "type": "string", "description": "Full file content" }
                    },
                    "required": ["path", "content"]
                }
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": "delegate_subagent",
                "description": "Spawn an isolated read-only research subagent to explore a subsystem and return a concise summary.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "task": { "type": "string", "description": "Specific research question or subsystem to investigate" }
                    },
                    "required": ["task"]
                }
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": "run_command",
                "description": "Run a shell command in the workspace root (e.g. cargo check, npm test).",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "command": { "type": "string", "description": "Shell command to execute" },
                        "stdin_input": { "type": "string", "description": "Optional text to pipe into stdin for interactive prompts (e.g. 'y\\n')" },
                        "timeout_secs": { "type": "integer", "description": "Timeout in seconds (default 60)" }
                    },
                    "required": ["command"]
                }
            }
        }),
    ]
}
