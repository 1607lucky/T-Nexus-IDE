use serde_json::{json, Value};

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
    let has_marker = has_detached_keyword(command) || has_stray_background_ampersand(command);
    if !has_marker {
        return DetachedCommand::NotDetached;
    }
    let mut normalized = strip_outer_bg_wrappers(command);
    if let Ok(re) = regex::Regex::new(
        r"(?i)(^|&&|\|\||[;(])(\s*(?:[A-Za-z_][A-Za-z0-9_]*=\S+\s+)*)\s*(?:nohup|setsid)\b\s*",
    ) {
        normalized = re.replace_all(&normalized, "$1$2").trim().to_string();
    }
    if let Ok(re) = regex::Regex::new(r"(?i)(?:[;&]\s*)?\bdisown\b\s*$") {
        normalized = re.replace_all(&normalized, "").trim().to_string();
    }
    normalized = strip_outer_bg_wrappers(&normalized);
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

fn strip_outer_bg_wrappers(command: &str) -> String {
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
        return trimmed;
    }
}

fn has_detached_keyword(command: &str) -> bool {
    let unquoted = strip_quoted_segments(command);
    regex::Regex::new(
        r"(?i)(?:^|&&|\|\||[;&(])\s*(?:[A-Za-z_][A-Za-z0-9_]*=\S+\s+)*(?:nohup|setsid|disown)(?:\s|$|;|&\s|$)",
    )
    .is_ok_and(|re| re.is_match(&unquoted))
}

fn strip_quoted_segments(command: &str) -> String {
    let mut out = String::with_capacity(command.len());
    let mut quote: char = '\0';
    let mut escaped = false;
    for ch in command.chars() {
        if escaped {
            escaped = false;
            continue;
        }
        if quote != '\'' && ch == '\\' {
            escaped = true;
            continue;
        }
        if quote != '\0' {
            if ch == quote {
                quote = '\0';
            }
            continue;
        }
        if ch == '\'' || ch == '"' {
            quote = ch;
            continue;
        }
        out.push(ch);
    }
    out
}

fn has_stray_background_ampersand(command: &str) -> bool {
    let bytes = command.as_bytes();
    let mut quote: u8 = 0;
    let mut escaped = false;
    for (idx, &byte) in bytes.iter().enumerate() {
        if escaped {
            escaped = false;
            continue;
        }
        if quote != b'\'' && byte == b'\\' {
            escaped = true;
            continue;
        }
        if quote != 0 {
            if byte == quote {
                quote = 0;
            }
            continue;
        }
        if byte == b'\'' || byte == b'"' {
            quote = byte;
            continue;
        }
        if byte != b'&' {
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
    parsed_args: &Value,
    emit: &mut F,
) -> anyhow::Result<Option<String>>
where
    F: FnMut(tnexus_protocol::AgentEventKind),
{
    let detached = if tool_name == "run_command" || tool_name == "run_background" {
        parsed_args
            .get("command")
            .and_then(Value::as_str)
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
        let started =
            crate::jobs::start_job(&ctx.workspace_roots[0], &json!({ "command": normalized }))
                .await?;
        return Ok(Some(format!(
            "{started}\nDetached command was auto-promoted to the background task panel."
        )));
    }
    Ok(None)
}

pub(crate) async fn gate_job_control<F>(
    ctx: &crate::tool_loop::ToolContext<'_>,
    tool_call_id: &str,
    tool_name: &str,
    parsed_args: &Value,
    emit: &mut F,
) -> anyhow::Result<()>
where
    F: FnMut(tnexus_protocol::AgentEventKind),
{
    let job_id = parsed_args
        .get("job_id")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim();
    if tool_name == "write_job_stdin" {
        let input = parsed_args
            .get("input")
            .and_then(Value::as_str)
            .unwrap_or("");
        let summary = if job_id.is_empty() {
            "向运行中的后台任务发送标准输入".to_string()
        } else {
            format!("向后台任务 {job_id} 发送标准输入")
        };
        let args = json!({ "command": input, "_summary": summary });
        crate::approval::gate_shell_tool(ctx, tool_call_id, &args, emit, None).await?;
    } else if tool_name == "stop_job" && ctx.manual_mode {
        let args = json!({
            "command": format!("stop_job {job_id}"),
            "_summary": format!("停止运行中的后台任务 {job_id}")
        });
        crate::approval::gate_shell_tool(ctx, tool_call_id, &args, emit, None).await?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ignores_non_detached_and_quoted_commands() {
        for cmd in [
            "ls -la && pwd",
            "echo hi > /tmp/x 2>&1",
            r#"curl -s "https://api.example.com/search?a=1&b=2""#,
            "echo 'foo & bar' && echo a \\& b",
            "rm nohup.out && cat \"nohup.log\"",
        ] {
            assert!(
                matches!(classify_detached_command(cmd), DetachedCommand::NotDetached),
                "expected NotDetached for: {cmd}"
            );
        }
    }

    #[test]
    fn classifies_managed_and_unmanageable_detached_commands() {
        for (input, expected) in [
            ("python3 app.py & disown", "python3 app.py"),
            ("python3 app.py &", "python3 app.py"),
            (
                "nohup python3 app.py > /tmp/app.log 2>&1 &",
                "python3 app.py > /tmp/app.log 2>&1",
            ),
            (
                "PORT=3000 nohup node server.js &",
                "PORT=3000 node server.js",
            ),
            ("setsid python3 app.py", "python3 app.py"),
            ("(python3 app.py &)", "python3 app.py"),
        ] {
            assert!(
                matches!(classify_detached_command(input), DetachedCommand::Managed(ref cmd) if cmd == expected),
                "expected Managed({expected}) for: {input}"
            );
        }
        for cmd in [
            "cmd1 & cmd2",
            r#"python3 -c 'import subprocess; subprocess.Popen(["app"], start_new_session=True)'"#,
        ] {
            assert!(
                matches!(
                    classify_detached_command(cmd),
                    DetachedCommand::Unmanageable(_)
                ),
                "expected Unmanageable for: {cmd}"
            );
        }
    }
}
