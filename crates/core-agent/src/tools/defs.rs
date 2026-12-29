use serde_json::{json, Value};

pub fn extra_read_tools() -> Vec<Value> {
    let mut defs = search_read_tools();
    defs.extend(inspect_read_tools());
    defs
}

fn search_read_tools() -> Vec<Value> {
    vec![
        tool(
            "glob_file_search",
            "Find files by glob pattern such as **/*.rs or src/**/*.ts.",
            json!({
                "type": "object",
                "properties": {
                    "pattern": { "type": "string" },
                    "path": { "type": "string", "description": "Optional relative directory" }
                },
                "required": ["pattern"]
            }),
        ),
        tool(
            "web_fetch",
            "Fetch a URL and return readable text for documentation or pages.",
            json!({
                "type": "object",
                "properties": { "url": { "type": "string" } },
                "required": ["url"]
            }),
        ),
        tool(
            "fetch_rules",
            "Load workspace rules, including glob/alwaysApply filtered rules.",
            json!({
                "type": "object",
                "properties": { "path": { "type": "string", "description": "Optional file path to match globs" } }
            }),
        ),
        tool(
            "read_skill",
            "Read the full instructions of an installed skill by name (only when the user's request clearly matches that skill).",
            json!({
                "type": "object",
                "properties": { "name": { "type": "string", "description": "Skill name from <available_skills>" } },
                "required": ["name"]
            }),
        ),
        tool(
            "ask_question",
            "Ask the user a clarifying question and wait for the answer.",
            json!({
                "type": "object",
                "properties": {
                    "prompt": { "type": "string" },
                    "options": { "type": "array", "items": { "type": "string" } }
                },
                "required": ["prompt"]
            }),
        ),
        tool(
            "todo_write",
            "Replace the Agent todo list to track multi-step tasks. Always send the full ordered list.",
            json!({
                "type": "object",
                "properties": {
                    "items": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "properties": {
                                "id": { "type": "string", "description": "Stable short task id" },
                                "content": { "type": "string", "description": "Concise task description" },
                                "status": { "type": "string", "enum": ["pending", "in_progress", "completed"], "description": "Task status" }
                            },
                            "required": ["content"]
                        }
                    }
                },
                "required": ["items"]
            }),
        ),
    ]
}

fn inspect_read_tools() -> Vec<Value> {
    vec![
        tool(
            "todo_read",
            "Read the current Agent todo list.",
            json!({ "type": "object", "properties": {} }),
        ),
        tool(
            "read_lints",
            "Request current LSP diagnostics for a file or the workspace.",
            json!({
                "type": "object",
                "properties": { "path": { "type": "string" } }
            }),
        ),
        tool(
            "mcp_list_resources",
            "List MCP resources from connected servers.",
            json!({ "type": "object", "properties": { "server": { "type": "string" } } }),
        ),
        tool(
            "mcp_read_resource",
            "Read one MCP resource by URI.",
            json!({
                "type": "object",
                "properties": {
                    "server": { "type": "string" },
                    "uri": { "type": "string" }
                },
                "required": ["uri"]
            }),
        ),
        tool(
            "mcp_list_prompts",
            "List MCP prompts from connected servers.",
            json!({ "type": "object", "properties": { "server": { "type": "string" } } }),
        ),
        tool(
            "browser_navigate",
            "Open a URL in the IDE browser panel and return page text.",
            json!({
                "type": "object",
                "properties": { "url": { "type": "string" } },
                "required": ["url"]
            }),
        ),
        tool(
            "browser_snapshot",
            "Return visible text and a compact outline of the current browser page.",
            json!({ "type": "object", "properties": {} }),
        ),
    ]
}

pub fn extra_write_tools() -> Vec<Value> {
    let mut defs = file_write_tools();
    defs.extend(background_job_tools());
    defs.extend(browser_write_tools());
    defs
}

fn file_write_tools() -> Vec<Value> {
    vec![
        tool(
            "multi_edit",
            "Atomically apply multiple disjoint search/replace edits to a single file with one rollback checkpoint. Each `search` is matched verbatim against the file before any edit in the batch; edits must not overlap.",
            json!({
                "type": "object",
                "properties": {
                    "path": { "type": "string", "description": "Workspace-relative file path" },
                    "edits": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "properties": {
                                "search": { "type": "string", "description": "Exact existing verbatim snippet" },
                                "replace": { "type": "string", "description": "Complete replacement snippet" }
                            },
                            "required": ["search", "replace"]
                        }
                    }
                },
                "required": ["path", "edits"]
            }),
        ),
        tool(
            "delete_file",
            "Delete a workspace file after creating a checkpoint.",
            json!({
                "type": "object",
                "properties": { "path": { "type": "string" } },
                "required": ["path"]
            }),
        ),
        tool(
            "rename_file",
            "Rename or move a workspace file after creating a checkpoint.",
            json!({
                "type": "object",
                "properties": {
                    "from": { "type": "string" },
                    "to": { "type": "string" }
                },
                "required": ["from", "to"]
            }),
        ),
    ]
}

fn background_job_tools() -> Vec<Value> {
    vec![
        tool(
            "run_background",
            "Start a long-running command (dev server, watcher, daemon) and return a job id. Use this for long-running processes so they appear in the UI background task panel with logs and stop controls.",
            json!({
                "type": "object",
                "properties": {
                    "command": { "type": "string" },
                    "description": { "type": "string", "description": "Concise human-readable explanation (in the user's language) of what this background task does" }
                },
                "required": ["command"]
            }),
        ),
        tool(
            "await_job",
            "Read output or exit status of a background job. Waits until new output arrives, the job exits, or `wait_secs` elapses.",
            json!({
                "type": "object",
                "properties": {
                    "job_id": { "type": "string" },
                    "wait_secs": { "type": "integer", "description": "Optional seconds to wait (1-30, default 3)" }
                },
                "required": ["job_id"]
            }),
        ),
        tool(
            "write_job_stdin",
            "Send stdin to a running background job.",
            json!({
                "type": "object",
                "properties": {
                    "job_id": { "type": "string" },
                    "input": { "type": "string" }
                },
                "required": ["job_id", "input"]
            }),
        ),
        tool(
            "stop_job",
            "Stop a running background job started via `run_background`.",
            json!({
                "type": "object",
                "properties": {
                    "job_id": { "type": "string" }
                },
                "required": ["job_id"]
            }),
        ),
    ]
}

fn browser_write_tools() -> Vec<Value> {
    vec![
        tool(
            "browser_click",
            "Click an element in the IDE browser by CSS selector.",
            json!({
                "type": "object",
                "properties": { "selector": { "type": "string" } },
                "required": ["selector"]
            }),
        ),
        tool(
            "browser_type",
            "Type text into an element in the IDE browser by CSS selector.",
            json!({
                "type": "object",
                "properties": {
                    "selector": { "type": "string" },
                    "text": { "type": "string" }
                },
                "required": ["selector", "text"]
            }),
        ),
        tool(
            "generate_image",
            "Generate a real AI image using the configured image model (or the active session model) and save it to `path`.",
            json!({
                "type": "object",
                "properties": {
                    "prompt": { "type": "string", "description": "Detailed visual prompt describing the image to generate" },
                    "path": { "type": "string", "description": "Relative output filename (e.g. 'christmas_tree.png')" },
                    "size": { "type": "string", "description": "Optional size such as '1024x1024', '1536x1024', or '1024x1536'" }
                },
                "required": ["prompt", "path"]
            }),
        ),
    ]
}

fn tool(name: &str, description: &str, parameters: Value) -> Value {
    json!({
        "type": "function",
        "function": { "name": name, "description": description, "parameters": parameters }
    })
}
