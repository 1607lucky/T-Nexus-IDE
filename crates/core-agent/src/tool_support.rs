use serde_json::{json, Value};

use tnexus_protocol::{ChatMessage, ChatRole, ToolCall};

const READ_ONLY_TOOLS: &[&str] = &[
    "search_codebase",
    "read_file",
    "list_dir",
    "grep_search",
    "web_search",
    "web_fetch",
    "glob_file_search",
    "fetch_rules",
    "read_skill",
    "ask_question",
    "todo_read",
    "read_lints",
    "mcp_list_resources",
    "mcp_read_resource",
    "mcp_list_prompts",
    "browser_navigate",
    "browser_snapshot",
];

const WRITE_TOOLS: &[&str] = &[
    "edit_file",
    "multi_edit",
    "write_file",
    "delete_file",
    "rename_file",
    "generate_image",
    "browser_click",
    "browser_type",
];

pub fn is_read_only_tool(name: &str) -> bool {
    READ_ONLY_TOOLS.contains(&name)
}

pub(crate) fn is_write_tool(name: &str) -> bool {
    WRITE_TOOLS.contains(&name)
}

pub(crate) fn parse_tool_args(raw: &str) -> anyhow::Result<Value> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(json!({}));
    }
    if let Ok(v) = serde_json::from_str::<Value>(trimmed) {
        return Ok(v);
    }
    if let Ok(v) = json5::from_str::<Value>(trimmed) {
        return Ok(v);
    }
    let unfenced = trimmed
        .trim_start_matches("```json")
        .trim_start_matches("```")
        .trim_end_matches("```")
        .trim();
    if let Ok(v) = json5::from_str::<Value>(unfenced) {
        return Ok(v);
    }
    anyhow::bail!("Invalid JSON arguments for tool call. Please fix the JSON syntax and retry.")
}

pub(crate) fn count_recent_failures(history: &[ChatMessage], tool_name: &str) -> usize {
    history
        .iter()
        .rev()
        .take(8)
        .filter(|m| matches!(&m.role, ChatRole::Tool) && m.content.starts_with("Tool error:"))
        .filter(|m| {
            let Some(id) = m.tool_call_id.as_deref() else {
                return false;
            };
            history.iter().rev().take(12).any(|a| {
                a.tool_calls.as_ref().is_some_and(|calls| {
                    calls
                        .iter()
                        .any(|c| c.id == id && c.function.name == tool_name)
                })
            })
        })
        .count()
}

pub(crate) enum DetachedCommand {
    NotDetached,
    Managed(String),
    Unmanageable(String),
}

pub(crate) fn classify_detached_command(command: &str) -> DetachedCommand {
    let lower = command.to_ascii_lowercase();
    if let Some(marker) = [
        "subprocess.popen",
        "start_new_session",
        "os.fork",
        "os.setsid",
        "daemonize",
    ]
    .iter()
    .find(|marker| lower.contains(*marker))
    {
        return DetachedCommand::Unmanageable(format!(
            "命令包含 `{marker}`，会在脚本内部自行脱离进程，无法纳入任务面板托管（无法查看日志或停止）"
        ));
    }
    let has_marker = lower.contains("nohup")
        || lower.contains("setsid")
        || lower.contains("disown")
        || has_stray_background_ampersand(command);
    if !has_marker {
        return DetachedCommand::NotDetached;
    }
    let mut normalized = command.trim().to_string();
    loop {
        let trimmed = normalized.trim().to_string();
        if trimmed.starts_with('(') && trimmed.ends_with(')') && outer_parens_balanced(&trimmed) {
            normalized = trimmed[1..trimmed.len() - 1].trim().to_string();
            continue;
        }
        if trimmed.ends_with('&') && !trimmed.ends_with("&&") {
            normalized = trimmed[..trimmed.len() - 1].trim_end().to_string();
            continue;
        }
        normalized = trimmed;
        break;
    }
    if let Ok(re) = regex::Regex::new(r"(?i)\b(?:nohup|setsid|disown)\b\s*") {
        normalized = re.replace_all(&normalized, "").trim().to_string();
    }
    if normalized.is_empty() {
        return DetachedCommand::Unmanageable("无法从命令中提取可托管的前台进程".into());
    }
    if has_stray_background_ampersand(&normalized) {
        return DetachedCommand::Unmanageable(
            "命令包含复杂的后台运行组合，无法安全自动托管".into(),
        );
    }
    DetachedCommand::Managed(normalized)
}

fn has_stray_background_ampersand(command: &str) -> bool {
    let bytes = command.as_bytes();
    for (idx, byte) in bytes.iter().enumerate() {
        if *byte != b'&' {
            continue;
        }
        let prev = if idx > 0 { bytes[idx - 1] } else { 0 };
        let next = if idx + 1 < bytes.len() {
            bytes[idx + 1]
        } else {
            0
        };
        if prev == b'&' || next == b'&' || prev == b'>' || next == b'>' {
            continue;
        }
        return true;
    }
    false
}

fn outer_parens_balanced(text: &str) -> bool {
    let mut depth = 0i32;
    for (idx, ch) in text.char_indices() {
        match ch {
            '(' => depth += 1,
            ')' => {
                depth -= 1;
                if depth == 0 && idx + 1 < text.len() {
                    return false;
                }
                if depth < 0 {
                    return false;
                }
            }
            _ => {}
        }
    }
    depth == 0
}

pub(crate) async fn handle_shell_detached<F>(
    ctx: &crate::tool_loop::ToolContext<'_>,
    tool_call_id: &str,
    tool_name: &str,
    parsed_args: &serde_json::Value,
    emit: &mut F,
) -> anyhow::Result<Option<String>>
where
    F: FnMut(tnexus_protocol::AgentEventKind),
{
    let detached = if tool_name == "run_command" {
        parsed_args
            .get("command")
            .and_then(serde_json::Value::as_str)
            .map(classify_detached_command)
            .unwrap_or(DetachedCommand::NotDetached)
    } else {
        DetachedCommand::NotDetached
    };
    let force_reason = match &detached {
        DetachedCommand::Unmanageable(reason) => Some(reason.as_str()),
        _ => None,
    };
    crate::approval::gate_shell_tool(ctx, tool_call_id, parsed_args, emit, force_reason).await?;
    if let DetachedCommand::Managed(normalized) = detached {
        let started = crate::jobs::start_job(
            &ctx.workspace_roots[0],
            &serde_json::json!({ "command": normalized }),
        )
        .await?;
        return Ok(Some(format!(
            "{started}\nDetached command was auto-promoted to the background task panel."
        )));
    }
    Ok(None)
}

pub(crate) fn is_network_tool(name: &str) -> bool {
    matches!(
        name,
        "web_search"
            | "web_fetch"
            | "browser_navigate"
            | "browser_snapshot"
            | "browser_click"
            | "browser_type"
            | "mcp_list_resources"
            | "mcp_read_resource"
            | "mcp_list_prompts"
    )
}

pub(crate) fn skip_remaining_tools(
    remaining: impl Iterator<Item = ToolCall>,
    history: &mut Vec<ChatMessage>,
) {
    for skipped in remaining {
        history.push(ChatMessage {
            role: ChatRole::Tool,
            content: "[Skipped] Not executed because the user rejected a previous approval."
                .to_string(),
            tool_call_id: Some(skipped.id),
            tool_calls: None,
            images: None,
            reasoning_content: None,
        });
    }
}

/// Maximum characters of a tool output forwarded to the client stream.
/// Oversized output is truncated (head + tail) so a single huge command result
/// cannot flood the event stream and crowd out later `tool_result` frames.
const MAX_STREAMED_OUTPUT_CHARS: usize = 24_000;

pub fn truncate_streamed_output(output: &str) -> String {
    let count = output.chars().count();
    if count <= MAX_STREAMED_OUTPUT_CHARS {
        return output.to_string();
    }
    let head_len = MAX_STREAMED_OUTPUT_CHARS * 2 / 3;
    let tail_len = MAX_STREAMED_OUTPUT_CHARS - head_len;
    let head: String = output.chars().take(head_len).collect();
    let tail: String = output.chars().skip(count - tail_len).collect();
    format!(
        "{head}\n... [{} chars truncated for streaming; full output kept in history] ...\n{tail}",
        count - MAX_STREAMED_OUTPUT_CHARS
    )
}

#[cfg(test)]
mod detached_tests {
    use super::*;

    #[test]
    fn classifies_detached_shell_commands() {
        assert!(matches!(
            classify_detached_command("ls -la && pwd"),
            DetachedCommand::NotDetached
        ));
        assert!(matches!(
            classify_detached_command("echo hi > /tmp/x 2>&1"),
            DetachedCommand::NotDetached
        ));
        assert!(
            matches!(classify_detached_command("python3 app.py &"), DetachedCommand::Managed(cmd) if cmd == "python3 app.py")
        );
        assert!(
            matches!(classify_detached_command("nohup python3 app.py > /tmp/app.log 2>&1 &"), DetachedCommand::Managed(cmd) if cmd == "python3 app.py > /tmp/app.log 2>&1")
        );
        assert!(
            matches!(classify_detached_command("setsid python3 app.py"), DetachedCommand::Managed(cmd) if cmd == "python3 app.py")
        );
        assert!(
            matches!(classify_detached_command("(python3 app.py &)"), DetachedCommand::Managed(cmd) if cmd == "python3 app.py")
        );
        assert!(matches!(
            classify_detached_command("cmd1 & cmd2"),
            DetachedCommand::Unmanageable(_)
        ));
        assert!(matches!(
            classify_detached_command(
                r#"python3 -c 'import subprocess; subprocess.Popen(["app"], start_new_session=True)'"#
            ),
            DetachedCommand::Unmanageable(_)
        ));
    }
}
