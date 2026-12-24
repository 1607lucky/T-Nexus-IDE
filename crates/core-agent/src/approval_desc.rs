use serde_json::Value;

/// Builds a concise, human-readable Chinese description of what a write tool will do.
pub fn describe_write_tool(tool_name: &str, args: &Value) -> String {
    let path = args
        .get("path")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim();
    match tool_name {
        "edit_file" if !path.is_empty() => format!("局部编辑文件 `{path}`"),
        "multi_edit" => {
            let count = args
                .get("edits")
                .and_then(Value::as_array)
                .map_or(0, Vec::len);
            if path.is_empty() {
                format!("应用 {count} 处局部文本替换")
            } else {
                format!("对文件 `{path}` 应用 {count} 处局部替换")
            }
        }
        "write_file" if !path.is_empty() => format!("创建或覆写文件 `{path}`"),
        "delete_file" if !path.is_empty() => format!("删除文件 `{path}`（可从检查点回滚）"),
        "rename_file" => {
            let from = args.get("from").and_then(Value::as_str).unwrap_or("");
            let to = args.get("to").and_then(Value::as_str).unwrap_or("");
            format!("将 `{from}` 重命名或移动为 `{to}`")
        }
        "generate_image" if !path.is_empty() => format!("生成图片并保存到 `{path}`"),
        "browser_click" => {
            let sel = args.get("selector").and_then(Value::as_str).unwrap_or("");
            format!("点击页面元素 `{sel}`")
        }
        "browser_type" => {
            let sel = args.get("selector").and_then(Value::as_str).unwrap_or("");
            format!("向页面输入框 `{sel}` 输入文本")
        }
        _ => format!("执行写入操作 `{tool_name}`"),
    }
}

/// Builds a compact diff/content preview for file write/edit/delete/browser approval prompts.
pub fn build_write_preview(tool_name: &str, args: &Value) -> Option<String> {
    match tool_name {
        "edit_file" => {
            let old = args
                .get("search")
                .or_else(|| args.get("old_str"))
                .and_then(Value::as_str)
                .unwrap_or("");
            let new = args
                .get("replace")
                .or_else(|| args.get("new_str"))
                .and_then(Value::as_str)
                .unwrap_or("");
            let lines: Vec<String> = old
                .lines()
                .take(6)
                .map(|l| format!("- {l}"))
                .chain(new.lines().take(6).map(|l| format!("+ {l}")))
                .collect();
            (!lines.is_empty()).then(|| lines.join("\n"))
        }
        "multi_edit" => {
            let n = args
                .get("edits")
                .and_then(Value::as_array)
                .map_or(0, Vec::len);
            Some(format!("共 {n} 处局部替换（已自动创建回滚检查点）"))
        }
        "write_file" => {
            let content = args.get("content").and_then(Value::as_str).unwrap_or("");
            let total = content.lines().count();
            let head: Vec<String> = content.lines().take(6).map(|l| format!("+ {l}")).collect();
            Some(format!("共 {total} 行:\n{}", head.join("\n")))
        }
        "delete_file" => Some("将永久删除该文件（可通过检查点回滚）".into()),
        "rename_file" => {
            let from = args.get("from").and_then(Value::as_str).unwrap_or("");
            let to = args.get("to").and_then(Value::as_str).unwrap_or("");
            Some(format!("- {from}\n+ {to}"))
        }
        "browser_type" => args
            .get("text")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .map(|s| format!("输入内容：{}", truncate_chars(s, 160))),
        _ => None,
    }
}

/// Builds a human-readable Chinese description for an MCP tool call.
pub fn describe_mcp_tool(
    server_name: Option<&str>,
    raw_name: Option<&str>,
    description: Option<&str>,
    fallback_name: &str,
) -> String {
    let desc = description
        .map(first_sentence)
        .filter(|s| !s.is_empty())
        .map(|s| truncate_chars(&s, 160));
    match (server_name, raw_name, desc) {
        (Some(srv), Some(raw), Some(d)) => format!("{d}（MCP：{srv} / {raw}）"),
        (Some(srv), Some(raw), None) => format!("调用 MCP 服务 `{srv}` 的 `{raw}` 工具"),
        (_, _, Some(d)) => d,
        _ => format!("调用外部 MCP 工具 `{fallback_name}`"),
    }
}

/// Formats MCP tool arguments as a compact, readable JSON preview.
pub fn format_mcp_args_preview(args: &Value) -> Option<String> {
    let is_empty = match args {
        Value::Null => true,
        Value::Object(map) => map.is_empty(),
        Value::Array(arr) => arr.is_empty(),
        _ => false,
    };
    if is_empty {
        return None;
    }
    let pretty = serde_json::to_string_pretty(args).ok()?;
    let mut lines: Vec<&str> = pretty.lines().collect();
    let truncated_lines = lines.len() > 14;
    if truncated_lines {
        lines.truncate(14);
    }
    let mut out = lines.join("\n");
    if truncated_lines {
        out.push_str("\n…");
    }
    Some(truncate_chars(&out, 700))
}

const SHELL_CONTAINS_RULES: &[(&[&str], &str)] = &[
    (&["rm -rf", "rm -fr"], "递归强制删除文件或目录"),
    (&["git push"], "向远程仓库推送 Git 提交"),
    (
        &["git reset", "git checkout", "git clean"],
        "重置或切换 Git 工作区状态",
    ),
    (
        &["git commit", "git merge", "git rebase"],
        "提交或整理 Git 历史记录",
    ),
    (
        &[
            "cargo test",
            "pytest",
            "vitest",
            "jest",
            "npm test",
            "npm run test",
            "go test",
        ],
        "运行项目测试套件",
    ),
    (
        &[
            "cargo build",
            "cargo check",
            "cargo clippy",
            "npm run build",
            "tsc",
            "vite build",
            "make",
        ],
        "编译、构建或静态检查代码",
    ),
    (
        &[
            "npm install",
            "npm i ",
            "pnpm install",
            "yarn add",
            "pip install",
            "brew install",
            "cargo install",
        ],
        "安装或更新软件包/项目依赖",
    ),
    (&["curl ", "wget "], "发起 HTTP 网络请求"),
    (&["ssh ", "scp ", "rsync "], "连接远程主机或同步文件"),
];

const SHELL_PREFIX_RULES: &[(&[&str], &str)] = &[
    (&["date", "cal"], "获取当前系统日期与时间"),
    (&["rm", "rmdir"], "删除本地文件或目录"),
    (&["git"], "查看或操作 Git 仓库"),
    (&["echo", "printf"], "输出文本内容"),
    (&["open", "xdg-open"], "打开本地文件、目录或链接"),
    (&["kill", "pkill", "killall"], "终止运行中的进程"),
    (&["docker", "docker-compose", "podman"], "操作本地容器服务"),
    (&["kubectl", "helm"], "操作 Kubernetes 集群资源"),
    (
        &["tar", "zip", "unzip", "gzip", "gunzip"],
        "压缩或解压归档文件",
    ),
    (&["pbcopy", "pbpaste", "xclip"], "读写系统剪贴板"),
    (
        &["sed", "awk", "sort", "uniq", "cut", "tr", "jq"],
        "处理或转换文本与 JSON 数据",
    ),
    (
        &["mkdir", "cp", "mv", "touch", "chmod", "chown", "ln"],
        "创建、移动或修改本地文件及权限",
    ),
    (
        &[
            "ls", "cat", "head", "tail", "find", "rg", "grep", "pwd", "wc", "uname", "whoami",
            "ps", "lsof", "df", "du", "which", "env", "sw_vers", "sysctl", "uptime", "hostname",
            "ifconfig", "ip", "netstat", "ss",
        ],
        "查看本机目录、文件内容或系统运行状态",
    ),
    (
        &["python", "python3", "node", "bash", "sh", "zsh"],
        "运行本地脚本或程序",
    ),
];

/// Infers a concise Chinese summary explaining what a shell command is doing.
pub fn describe_shell_command(cmd: &str) -> String {
    let trimmed = strip_command_preamble(cmd.trim());
    if trimmed.is_empty() {
        return "执行终端命令".into();
    }
    let lower = trimmed.to_ascii_lowercase();
    for (needles, label) in SHELL_CONTAINS_RULES {
        if contains_any(&lower, needles) {
            return (*label).into();
        }
    }
    for (prefixes, label) in SHELL_PREFIX_RULES {
        if starts_with_any(&lower, prefixes) {
            return (*label).into();
        }
    }
    if let Some(bin) = trimmed.split_whitespace().next() {
        let name = bin.rsplit('/').next().unwrap_or(bin);
        if !name.is_empty() {
            return format!("运行终端命令 `{name}`");
        }
    }
    "执行终端命令".into()
}

fn strip_command_preamble(mut cmd: &str) -> &str {
    loop {
        cmd = cmd.trim_start();
        if let Some(rest) = cmd.strip_prefix("cd ") {
            if let Some(idx) = rest.find("&&") {
                cmd = &rest[idx + 2..];
                continue;
            }
        }
        let Some((head, tail)) = cmd.split_once(char::is_whitespace) else {
            return cmd;
        };
        if is_env_assignment(head) {
            cmd = tail;
            continue;
        }
        return cmd;
    }
}

fn is_env_assignment(token: &str) -> bool {
    let Some((key, _)) = token.split_once('=') else {
        return false;
    };
    !key.is_empty() && key.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
}

fn starts_with_word(lower: &str, word: &str) -> bool {
    lower == word
        || lower
            .strip_prefix(word)
            .is_some_and(|rest| rest.starts_with(char::is_whitespace))
}

fn starts_with_any(lower: &str, words: &[&str]) -> bool {
    words.iter().any(|w| starts_with_word(lower, w))
}

fn contains_any(lower: &str, needles: &[&str]) -> bool {
    needles.iter().any(|n| lower.contains(n))
}

fn first_sentence(text: &str) -> String {
    let line = text
        .lines()
        .map(str::trim)
        .find(|l| !l.is_empty())
        .unwrap_or("");
    line.to_string()
}

fn truncate_chars(text: &str, max_chars: usize) -> String {
    let mut iter = text.chars();
    let prefix: String = iter.by_ref().take(max_chars).collect();
    if iter.next().is_some() {
        format!("{prefix}…")
    } else {
        prefix
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn describes_mcp_shell_and_write_approvals() {
        assert!(describe_mcp_tool(
            Some("t-nexus"),
            Some("ssh_exec"),
            Some("Execute shell command on remote server.\nMore details."),
            "mcp__t-nexus__ssh_exec",
        )
        .contains("Execute shell command on remote server."));
        assert_eq!(
            describe_shell_command("cargo test --workspace"),
            "运行项目测试套件"
        );
        assert_eq!(
            describe_shell_command(r#"date "+%Y-%m-%d %H:%M:%S %A""#),
            "获取当前系统日期与时间"
        );
        assert_eq!(
            describe_shell_command("TZ=UTC date"),
            "获取当前系统日期与时间"
        );
        assert_eq!(
            describe_shell_command("ls -la"),
            "查看本机目录、文件内容或系统运行状态"
        );
        assert_eq!(
            describe_shell_command("ffmpeg -i a.mp4 b.gif"),
            "运行终端命令 `ffmpeg`"
        );
        assert!(
            describe_write_tool("edit_file", &json!({ "path": "src/main.rs" }))
                .contains("src/main.rs")
        );
        assert!(
            format_mcp_args_preview(&json!({ "host": "prod", "cmd": "uptime" }))
                .unwrap()
                .contains("\"host\": \"prod\"")
        );
        assert!(format_mcp_args_preview(&json!({})).is_none());
    }
}
