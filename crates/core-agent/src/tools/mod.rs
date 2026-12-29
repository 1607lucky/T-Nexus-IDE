pub mod defs;
pub mod explore;
pub mod fetch;
pub mod fs;
pub mod glob;
pub mod image;
pub mod ops;
mod pdf;
pub mod subagent;
mod subagent_tools;
pub mod system;
pub mod web;

use anyhow::{bail, Context, Result};
use serde_json::{json, Value};
use std::path::PathBuf;
use tnexus_protocol::AgentEventKind;
use tokio_util::sync::CancellationToken;

pub struct ToolExec<'a> {
    pub roots: &'a [PathBuf],
    pub session_id: &'a str,
    pub tool_call_id: &'a str,
    pub tool_name: &'a str,
    pub args: &'a Value,
}

pub async fn execute_tool<F>(
    req: ToolExec<'_>,
    cancel: CancellationToken,
    emit: &mut F,
) -> Result<String>
where
    F: FnMut(AgentEventKind),
{
    let ToolExec {
        roots,
        session_id,
        tool_call_id,
        tool_name,
        args,
    } = req;
    match tool_name {
        "search_codebase" => system::search_codebase(roots, args).await,
        "list_dir" => explore::list_dir(roots, args),
        "grep_search" => explore::grep_search(roots, args).await,
        "web_search" => web::web_search(args, cancel).await,
        "web_fetch" | "browser_navigate" => fetch::web_fetch(args, cancel).await,
        "glob_file_search" => glob::glob_file_search(roots, args),
        "fetch_rules" => Ok(crate::rules::load_rules_for_path(
            &roots[0],
            args.get("path").and_then(Value::as_str),
        )),
        "read_skill" => Ok(crate::skills::read_skill_by_name(
            &roots[0],
            args.get("name").and_then(Value::as_str).unwrap_or(""),
        )),
        "read_file" => read_file_blocking(roots, args).await,
        "edit_file" => fs::edit_file(roots, session_id, args, emit),
        "multi_edit" => fs::multi_edit(roots, session_id, args, emit),
        "write_file" => fs::write_file(roots, session_id, args, emit),
        "delete_file" => ops::delete_file(roots, session_id, args, emit),
        "rename_file" => ops::rename_file(roots, session_id, args, emit),
        "run_command" => system::run_command(&roots[0], tool_call_id, args, cancel, emit).await,
        "run_background" => crate::jobs::start_job(&roots[0], args).await,
        "await_job" => crate::jobs::await_job(args, &cancel).await,
        "write_job_stdin" => crate::jobs::write_job_stdin(args).await,
        "stop_job" => crate::jobs::stop_job(args).await,
        "generate_image" => fs::generate_image_placeholder(roots, session_id, args, emit),
        other => bail!("Unknown tool: {other}"),
    }
}

pub(crate) async fn read_file_blocking(roots: &[PathBuf], args: &Value) -> Result<String> {
    let roots = roots.to_vec();
    let args = args.clone();
    tokio::task::spawn_blocking(move || fs::read_file(&roots, &args))
        .await
        .context("read_file task failed")?
}

pub fn tool_definitions() -> Vec<Value> {
    let mut defs = read_only_tool_definitions();
    defs.extend(write_tool_definitions());
    defs.extend(defs::extra_write_tools());
    defs
}

pub fn read_only_tool_definitions() -> Vec<Value> {
    let mut defs = builtin_read_tools();
    defs.extend(defs::extra_read_tools());
    defs
}

const UNBOUND_READ_TOOLS: &[&str] = &[
    "web_search",
    "web_fetch",
    "ask_question",
    "todo_write",
    "todo_read",
    "read_skill",
    "mcp_list_resources",
    "mcp_read_resource",
    "mcp_list_prompts",
    "browser_navigate",
    "browser_snapshot",
];

const UNBOUND_EXEC_TOOLS: &[&str] = &[
    "browser_click",
    "browser_type",
    "generate_image",
    "run_command",
    "run_background",
    "await_job",
    "write_job_stdin",
    "stop_job",
];

/// Returns true when a tool is permitted in unbound sessions (no project attached).
pub(crate) fn is_allowed_in_unbound(tool_name: &str, read_only: bool) -> bool {
    UNBOUND_READ_TOOLS.contains(&tool_name)
        || (!read_only && UNBOUND_EXEC_TOOLS.contains(&tool_name))
}

/// Returns the trimmed tool set for unbound sessions (no codebase tools; global skills & MCP allowed).
pub fn unbound_tool_definitions(read_only: bool) -> Vec<Value> {
    let all = if read_only {
        read_only_tool_definitions()
    } else {
        tool_definitions()
    };
    all.into_iter()
        .filter(|def| {
            let name = def
                .get("function")
                .and_then(|f| f.get("name"))
                .and_then(Value::as_str)
                .unwrap_or("");
            is_allowed_in_unbound(name, read_only)
        })
        .collect()
}

fn builtin_read_tools() -> Vec<Value> {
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
                "description": "Search workspace files with substring or regex, optional glob filter.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "query": { "type": "string", "description": "Text or regex to search for" },
                        "path": { "type": "string", "description": "Optional relative subdirectory to scope search" },
                        "case_sensitive": { "type": "boolean", "description": "Case-sensitive match (default false)" },
                        "regex": { "type": "boolean", "description": "Treat query as a regular expression" },
                        "glob": { "type": "string", "description": "Optional glob such as *.rs" }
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
                "description": "Read a workspace file with 1-based line numbers (also supports images, PDFs, and .ipynb). Output is capped at 32KB; for large files use start_line and end_line to read specific sections. Always read relevant lines before calling edit_file.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "path": { "type": "string", "description": "Workspace-relative file path (no leading '/' or '..')" },
                        "start_line": { "type": "integer", "description": "1-based inclusive start line" },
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
                "description": "Edit an existing file using exact search/replace (creates a rollback checkpoint automatically). `search` must match existing file text verbatim including indentation and whitespace; include enough surrounding context lines so it matches uniquely. If a match fails, re-read the file around the target lines before retrying. For multiple disjoint edits in one file, prefer `multi_edit`.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "path": { "type": "string", "description": "Workspace-relative file path" },
                        "search": { "type": "string", "description": "Exact existing verbatim snippet to replace (must include whitespace/indentation)" },
                        "replace": { "type": "string", "description": "Complete drop-in replacement snippet (empty string to delete)" }
                    },
                    "required": ["path", "search", "replace"]
                }
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": "write_file",
                "description": "Create a new file or overwrite an entire existing file relative to the workspace root (creates parent dirs and a rollback checkpoint automatically). Prefer `edit_file`/`multi_edit` when modifying existing files.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "path": { "type": "string", "description": "Workspace-relative file path" },
                        "content": { "type": "string", "description": "Complete file contents" }
                    },
                    "required": ["path", "content"]
                }
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": "delegate_subagent",
                "description": "Spawn a worker subagent for independent subtasks. Emit multiple delegate_subagent calls in one step to run up to 4 in parallel. kind=explore (default) is read-only; kind=shell may run commands; kind=edit may write/edit files. Never assign two concurrent edit workers to the same file.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "name": { "type": "string", "description": "Short worker label shown in the UI" },
                        "task": { "type": "string", "description": "Self-contained brief: exact files/scope, goal, and what to return" },
                        "kind": { "type": "string", "enum": ["explore", "shell", "edit"], "description": "Worker capability: explore (read-only), shell, or edit" }
                    },
                    "required": ["task"]
                }
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": "run_command",
                "description": "Execute a shell command in the workspace root (stateless per call; chain dependent commands with `&&`). Use for builds, tests, typechecks, linters, and git — never for reading/searching files when read_file/grep_search/glob_file_search apply. For long-running servers/watchers/daemons use `run_background`.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "command": { "type": "string", "description": "Shell command to execute" },
                        "description": { "type": "string", "description": "Concise human-readable explanation (in the user's language) of what this command does, shown in the approval prompt" },
                        "stdin_input": { "type": "string", "description": "Optional text piped to stdin for interactive prompts (e.g. 'y\\n')" },
                        "timeout_secs": { "type": "integer", "description": "Timeout in seconds (default 60)" }
                    },
                    "required": ["command"]
                }
            }
        }),
    ]
}
