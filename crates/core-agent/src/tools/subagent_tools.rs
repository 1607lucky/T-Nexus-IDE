use serde_json::{json, Value};

use crate::tools::read_only_tool_definitions;

pub const SUBAGENT_READ_TOOLS: &[&str] = &[
    "search_codebase",
    "list_dir",
    "grep_search",
    "read_file",
    "glob_file_search",
    "web_search",
];

pub fn build_subagent_tools(kind: &str) -> Vec<Value> {
    let mut tools: Vec<Value> = read_only_tool_definitions()
        .into_iter()
        .filter(|def| {
            let name = def
                .get("function")
                .and_then(|f| f.get("name"))
                .and_then(Value::as_str)
                .unwrap_or("");
            SUBAGENT_READ_TOOLS.contains(&name)
        })
        .collect();
    if kind == "shell" {
        tools.push(json!({
            "type": "function",
            "function": {
                "name": "run_command",
                "description": "Run a workspace command to reproduce or verify the delegated task.",
                "parameters": {
                    "type": "object",
                    "properties": { "command": { "type": "string" } },
                    "required": ["command"]
                }
            }
        }));
    }
    if kind == "edit" {
        tools.push(json!({
            "type": "function",
            "function": {
                "name": "write_file",
                "description": "Create or overwrite a workspace file. Creates a checkpoint.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "path": { "type": "string" },
                        "content": { "type": "string" }
                    },
                    "required": ["path", "content"]
                }
            }
        }));
        tools.push(json!({
            "type": "function",
            "function": {
                "name": "edit_file",
                "description": "Apply a search/replace edit. Creates a checkpoint.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "path": { "type": "string" },
                        "search": { "type": "string" },
                        "replace": { "type": "string" }
                    },
                    "required": ["path", "search", "replace"]
                }
            }
        }));
        tools.push(json!({
            "type": "function",
            "function": {
                "name": "multi_edit",
                "description": "Apply multiple search/replace edits to one file with a single checkpoint.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "path": { "type": "string" },
                        "edits": { "type": "array", "items": { "type": "object" } }
                    },
                    "required": ["path", "edits"]
                }
            }
        }));
    }
    tools
}
