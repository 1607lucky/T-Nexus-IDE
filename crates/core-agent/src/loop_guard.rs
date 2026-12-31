use std::collections::HashMap;

use serde_json::Value;
use tnexus_protocol::ToolCall;

use crate::safe_cmd::is_readonly_shell_command;
use crate::tool_support::parse_tool_args;

const EXPLORATION_TOOLS: &[&str] = &[
    "search_codebase",
    "read_file",
    "list_dir",
    "grep_search",
    "glob_file_search",
    "fetch_rules",
    "read_skill",
    "web_search",
    "web_fetch",
    "browser_snapshot",
    "todo_read",
    "read_lints",
    "mcp_list_resources",
    "mcp_list_prompts",
];

const MAX_IDENTICAL_READ_STEPS: usize = 6;
const EXPLORATION_SYNTHESIS_HINT_STEPS: &[usize] = &[25, 40];

/// Detects repeated identical read-only exploration calls so the agent does not loop
/// re-reading the same file/query, while allowing write/shell verification loops.
#[derive(Default)]
pub struct ToolLoopGuard {
    read_counts: HashMap<String, usize>,
    last_step_signature: Option<String>,
    identical_steps: usize,
    consecutive_read_steps: usize,
    exploration_hint_pending: Option<usize>,
    consecutive_edit_failures: usize,
    unbound: bool,
}

impl ToolLoopGuard {
    #[cfg(test)]
    pub fn new() -> Self {
        Self::default()
    }

    pub fn with_unbound(unbound: bool) -> Self {
        Self {
            unbound,
            ..Self::default()
        }
    }

    pub fn is_exploration_tool(tool_name: &str) -> bool {
        EXPLORATION_TOOLS.contains(&tool_name)
    }

    /// Read-only shell exploration counts too, so repeated `sed`/`grep`/`cat` loops are caught.
    fn is_exploration_call(tool_name: &str, arguments: &str) -> bool {
        if Self::is_exploration_tool(tool_name) {
            return true;
        }
        tool_name == "run_command" && readonly_shell_command(arguments).is_some()
    }

    /// Records a call and returns how many times the identical call was seen since the last mutation.
    pub fn note_tool(&mut self, tool_name: &str, arguments: &str) -> usize {
        if !Self::is_exploration_call(tool_name, arguments) {
            self.read_counts.clear();
            return 0;
        }
        let key = if tool_name == "run_command" {
            format!(
                "run_command\u{1f}{}",
                readonly_shell_command(arguments).unwrap_or_default().trim()
            )
        } else {
            format!("{tool_name}\u{1f}{}", arguments.trim())
        };
        let count = self.read_counts.entry(key).or_insert(0);
        *count += 1;
        *count
    }

    /// Appends actionable hints for empty results, shell misuse, edit failures, and repeated identical calls.
    pub fn annotate(
        &mut self,
        tool_name: &str,
        arguments: &str,
        success: bool,
        repeats: usize,
        output: &mut String,
    ) {
        if matches!(tool_name, "edit_file" | "multi_edit") {
            if success {
                self.consecutive_edit_failures = 0;
            } else {
                self.consecutive_edit_failures += 1;
                if self.consecutive_edit_failures == 1 {
                    output.push_str(
                        "\n\n[Hint] Edit failed to match. Call `read_file` around the reported line hint to inspect exact verbatim lines and indentation before retrying.",
                    );
                } else {
                    output.push_str(&format!(
                        "\n\n[Hint] Edit failed {} times consecutively (stop-loss). Stop guessing patches: re-read the target region with `read_file` (or use `write_file` if the file is small) and verify your assumptions.",
                        self.consecutive_edit_failures
                    ));
                }
            }
        }
        if success && output.trim().is_empty() && Self::is_exploration_call(tool_name, arguments) {
            output.push_str(&format!(
                "\n\n[Hint] `{tool_name}` returned an empty result. Do not repeat the same call; verify the path/query or use a different tool."
            ));
        }
        if !self.unbound
            && tool_name == "run_command"
            && readonly_shell_command(arguments).is_some()
        {
            output.push_str(
                "\n\n[Hint] Prefer dedicated read_file / grep_search / glob_file_search / list_dir tools over shell cat/sed/grep for inspecting files.",
            );
        }
        if repeats >= 2 && tool_name != "await_job" {
            output.push_str(&format!(
                "\n\n[Hint] Identical `{tool_name}` call repeated {repeats} times with the same arguments. Reuse the previous result instead of calling it again; change your approach if the result was not useful."
            ));
        }
        if let Some(steps) = self.exploration_hint_pending.take() {
            output.push_str(&format!(
                "\n\n[Hint] You have spent {steps} consecutive read-only exploration steps. Avoid reading every file linearly — synthesize your findings so far, use `delegate_subagent` for isolated modules if needed, or deliver your structured analysis."
            ));
        }
    }

    /// Returns a stop reason when the model repeats the exact same all-read-only step too many times.
    pub fn observe_step(&mut self, calls: &[ToolCall]) -> Option<String> {
        let all_read_only = !calls.is_empty()
            && calls
                .iter()
                .all(|c| Self::is_exploration_call(&c.function.name, &c.function.arguments));
        if !all_read_only {
            self.last_step_signature = None;
            self.identical_steps = 0;
            self.consecutive_read_steps = 0;
            self.exploration_hint_pending = None;
            return None;
        }
        self.consecutive_read_steps += 1;
        if EXPLORATION_SYNTHESIS_HINT_STEPS.contains(&self.consecutive_read_steps) {
            self.exploration_hint_pending = Some(self.consecutive_read_steps);
        }
        let mut parts: Vec<String> = calls
            .iter()
            .map(|c| format!("{}\u{1f}{}", c.function.name, c.function.arguments.trim()))
            .collect();
        parts.sort();
        let sig = parts.join("\u{1e}");
        if self.last_step_signature.as_deref() == Some(sig.as_str()) {
            self.identical_steps += 1;
        } else {
            self.last_step_signature = Some(sig);
            self.identical_steps = 1;
        }
        if self.identical_steps >= MAX_IDENTICAL_READ_STEPS {
            return Some(format!(
                "Agent stopped: repeated the exact same read-only tool calls {} times. Please refine the request or tell the agent what to do next.",
                self.identical_steps
            ));
        }
        None
    }
}

fn readonly_shell_command(arguments: &str) -> Option<String> {
    let parsed = parse_tool_args(arguments).ok()?;
    let cmd = parsed.get("command").and_then(Value::as_str)?.trim();
    is_readonly_shell_command(cmd).then(|| cmd.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tnexus_protocol::ToolCallFunction;

    fn call(name: &str, args: &str) -> ToolCall {
        ToolCall {
            id: "c1".to_string(),
            call_type: "function".to_string(),
            function: ToolCallFunction {
                name: name.to_string(),
                arguments: args.to_string(),
            },
        }
    }

    #[test]
    fn repeated_read_calls_are_counted_and_hinted() {
        let mut guard = ToolLoopGuard::new();
        assert_eq!(guard.note_tool("read_file", r#"{"path":"a.ts"}"#), 1);
        assert_eq!(guard.note_tool("read_file", r#"{"path":"a.ts"}"#), 2);
        assert_eq!(guard.note_tool("read_file", r#"{"path":"b.ts"}"#), 1);
        let mut out = "contents".to_string();
        guard.annotate("read_file", "{}", true, 2, &mut out);
        assert!(out.contains("repeated 2 times"));
    }

    #[test]
    fn empty_exploration_result_gets_retry_hint() {
        let mut guard = ToolLoopGuard::new();
        let mut out = String::new();
        guard.annotate("read_file", "{}", true, 1, &mut out);
        assert!(out.contains("empty result"));
    }

    #[test]
    fn consecutive_edit_failures_escalate_to_stop_loss_and_reset_on_success() {
        let mut guard = ToolLoopGuard::new();
        let mut out1 = "Tool error: no match".to_string();
        guard.annotate("edit_file", "{}", false, 0, &mut out1);
        assert!(out1.contains("Call `read_file`"));

        let mut out2 = "Tool error: no match".to_string();
        guard.annotate("multi_edit", "{}", false, 0, &mut out2);
        assert!(out2.contains("2 times consecutively (stop-loss)"));

        let mut ok_out = "Edited a.rs".to_string();
        guard.annotate("edit_file", "{}", true, 0, &mut ok_out);
        assert!(!ok_out.contains("Hint"));

        let mut out3 = "Tool error: no match".to_string();
        guard.annotate("edit_file", "{}", false, 0, &mut out3);
        assert!(out3.contains("Call `read_file`"));
    }

    #[test]
    fn mutation_resets_repeat_counts() {
        let mut guard = ToolLoopGuard::new();
        assert_eq!(guard.note_tool("read_file", "{}"), 1);
        assert_eq!(guard.note_tool("read_file", "{}"), 2);
        assert_eq!(guard.note_tool("edit_file", "{}"), 0);
        assert_eq!(guard.note_tool("read_file", "{}"), 1);
    }

    #[test]
    fn repeated_identical_read_steps_trigger_abort() {
        let mut guard = ToolLoopGuard::new();
        let calls = vec![call("read_file", r#"{"path":"a.ts"}"#)];
        for _ in 0..(MAX_IDENTICAL_READ_STEPS - 1) {
            assert!(guard.observe_step(&calls).is_none());
        }
        assert!(guard.observe_step(&calls).is_some());
    }

    #[test]
    fn readonly_shell_exploration_is_guarded_and_hinted() {
        let mut guard = ToolLoopGuard::new();
        assert_eq!(
            guard.note_tool("run_command", r#"{"command":"sed -n '1,20p' Cargo.toml"}"#),
            1
        );
        assert_eq!(
            guard.note_tool("run_command", r#"{"command":"sed -n '1,20p' Cargo.toml"}"#),
            2
        );
        let mut out = "content".to_string();
        guard.annotate(
            "run_command",
            r#"{"command":"sed -n '1,20p' Cargo.toml"}"#,
            true,
            2,
            &mut out,
        );
        assert!(out.contains("Prefer dedicated read_file"));
        assert_eq!(
            guard.note_tool("run_command", r#"{"command":"rm -rf /tmp/x"}"#),
            0
        );
    }

    #[test]
    fn shell_and_job_steps_are_not_aborted() {
        let mut guard = ToolLoopGuard::new();
        let calls = vec![call("run_command", r#"{"command":"npm test"}"#)];
        for _ in 0..(MAX_IDENTICAL_READ_STEPS + 2) {
            assert!(guard.observe_step(&calls).is_none());
        }
    }
}
