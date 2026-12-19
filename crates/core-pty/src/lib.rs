//! Cross-platform workspace command runner with timeout & output truncation.

use std::path::Path;
use std::time::Duration;

use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};
use tokio::process::Command;

const MAX_OUTPUT_CHARS: usize = 16_000;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CommandResult {
    pub exit_code: i32,
    pub output: String,
    pub timed_out: bool,
}

pub async fn run_workspace_command(
    workspace_root: &Path,
    command: &str,
    timeout_secs: u64,
) -> Result<CommandResult> {
    let mut cmd = if cfg!(target_os = "windows") {
        let mut c = Command::new("cmd");
        c.args(["/C", command]);
        c
    } else {
        let mut c = Command::new("sh");
        c.args(["-c", command]);
        c
    };

    cmd.current_dir(workspace_root);

    let dur = Duration::from_secs(timeout_secs.clamp(1, 300));
    match tokio::time::timeout(dur, cmd.output()).await {
        Ok(Ok(out)) => {
            let mut combined = String::new();
            let stdout = String::from_utf8_lossy(&out.stdout);
            let stderr = String::from_utf8_lossy(&out.stderr);
            if !stdout.is_empty() {
                combined.push_str(&stdout);
            }
            if !stderr.is_empty() {
                if !combined.is_empty() {
                    combined.push('\n');
                }
                combined.push_str(&stderr);
            }
            if combined.len() > MAX_OUTPUT_CHARS {
                combined.truncate(MAX_OUTPUT_CHARS);
                combined.push_str("\n... [output truncated]");
            }

            Ok(CommandResult {
                exit_code: out.status.code().unwrap_or(-1),
                output: combined,
                timed_out: false,
            })
        }
        Ok(Err(err)) => Err(err).with_context(|| format!("Failed to execute command: {command}")),
        Err(_) => Ok(CommandResult {
            exit_code: -1,
            output: format!("Command timed out after {}s", dur.as_secs()),
            timed_out: true,
        }),
    }
}
