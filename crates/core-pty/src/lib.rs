//! Cross-platform workspace command runner with timeout, cancellation, ANSI stripping,
//! port detection & output truncation.

mod ansi;
mod env_path;

pub use env_path::enriched_path;

use std::path::Path;
use std::process::Stdio;
use std::time::Duration;

use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWriteExt};
use tokio::process::Command;
use tokio::task::JoinHandle;
use tokio_util::sync::CancellationToken;

const MAX_OUTPUT_CHARS: usize = 16_000;
const MAX_CAPTURE_BYTES: usize = MAX_OUTPUT_CHARS * 4;
const PIPE_DRAIN_TIMEOUT: Duration = Duration::from_secs(2);

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CommandResult {
    pub exit_code: i32,
    pub output: String,
    pub timed_out: bool,
    pub cancelled: bool,
    #[serde(default)]
    pub detected_ports: Vec<u16>,
}

pub async fn run_workspace_command(
    workspace_root: &Path,
    command: &str,
    timeout_secs: u64,
) -> Result<CommandResult> {
    run_workspace_command_cancellable(
        workspace_root,
        command,
        timeout_secs,
        CancellationToken::new(),
    )
    .await
}

pub async fn run_workspace_command_cancellable(
    workspace_root: &Path,
    command: &str,
    timeout_secs: u64,
    cancel: CancellationToken,
) -> Result<CommandResult> {
    run_workspace_command_with_input(workspace_root, command, None, timeout_secs, cancel).await
}

pub async fn run_workspace_command_with_input(
    workspace_root: &Path,
    command: &str,
    stdin_input: Option<&str>,
    timeout_secs: u64,
    cancel: CancellationToken,
) -> Result<CommandResult> {
    run_workspace_command_streaming(
        workspace_root,
        command,
        stdin_input,
        timeout_secs,
        cancel,
        |_| {},
    )
    .await
}

pub async fn run_workspace_command_streaming<F>(
    workspace_root: &Path,
    command: &str,
    stdin_input: Option<&str>,
    timeout_secs: u64,
    cancel: CancellationToken,
    mut on_delta: F,
) -> Result<CommandResult>
where
    F: FnMut(String),
{
    if cancel.is_cancelled() {
        return Ok(cancelled_result());
    }

    let mut cmd = build_shell_command(workspace_root, command, stdin_input.is_some());
    let mut child = cmd
        .spawn()
        .with_context(|| format!("Failed to execute command: {command}"))?;

    if let (Some(input), Some(mut stdin)) = (stdin_input, child.stdin.take()) {
        let data = input.as_bytes().to_vec();
        tokio::spawn(async move {
            let _ = stdin.write_all(&data).await;
            let _ = stdin.shutdown().await;
        });
    }

    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<String>();
    let stdout_task = child
        .stdout
        .take()
        .map(|r| spawn_pipe_reader(r, tx.clone()));
    let stderr_task = child
        .stderr
        .take()
        .map(|r| spawn_pipe_reader(r, tx.clone()));
    drop(tx);

    let deadline = tokio::time::sleep(Duration::from_secs(timeout_secs.clamp(1, 300)));
    tokio::pin!(deadline);

    let exit_code = loop {
        tokio::select! {
            _ = cancel.cancelled() => {
                terminate_child(&mut child, stdout_task, stderr_task).await;
                return Ok(cancelled_result());
            }
            _ = &mut deadline => {
                terminate_child(&mut child, stdout_task, stderr_task).await;
                return Ok(CommandResult {
                    exit_code: -1,
                    output: format!("Command timed out after {}s", timeout_secs.clamp(1, 300)),
                    timed_out: true,
                    cancelled: false,
                    detected_ports: Vec::new(),
                });
            }
            Some(delta) = rx.recv() => {
                on_delta(delta);
            }
            status_res = child.wait() => {
                let status = status_res
                    .with_context(|| format!("Failed while waiting for command: {command}"))?;
                break status.code().unwrap_or(-1);
            }
        }
    };
    while let Ok(delta) = rx.try_recv() {
        on_delta(delta);
    }
    let stdout = collect_pipe(stdout_task).await;
    let stderr = collect_pipe(stderr_task).await;
    let clean = format_output(&stdout, &stderr);
    let detected_ports = ansi::detect_listening_ports(&clean);
    Ok(CommandResult {
        exit_code,
        output: clean,
        timed_out: false,
        cancelled: false,
        detected_ports,
    })
}

fn build_shell_command(workspace_root: &Path, command: &str, with_stdin: bool) -> Command {
    let sandbox = std::env::var("TNEXUS_SANDBOX").ok().as_deref() == Some("1");
    let mut cmd = if sandbox && cfg!(target_os = "macos") {
        let mut c = Command::new("sandbox-exec");
        c.args([
            "-p",
            "(version 1)(allow default)(deny network*)",
            "sh",
            "-c",
            command,
        ]);
        c
    } else if sandbox && cfg!(target_os = "linux") && Path::new("/usr/bin/unshare").exists() {
        let mut c = Command::new("unshare");
        c.args(["--net", "--", "sh", "-c", command]);
        c
    } else if cfg!(target_os = "windows") {
        let mut c = Command::new("cmd");
        c.args(["/C", command]);
        if sandbox {
            c.env("HTTP_PROXY", "http://127.0.0.1:9");
            c.env("HTTPS_PROXY", "http://127.0.0.1:9");
            c.env("ALL_PROXY", "http://127.0.0.1:9");
            c.env("http_proxy", "http://127.0.0.1:9");
            c.env("https_proxy", "http://127.0.0.1:9");
            c.env("all_proxy", "http://127.0.0.1:9");
            c.env("FTP_PROXY", "http://127.0.0.1:9");
            c.env("NO_PROXY", "");
            c.env("no_proxy", "");
            c.env("npm_config_proxy", "http://127.0.0.1:9");
            c.env("npm_config_https_proxy", "http://127.0.0.1:9");
            c.env("PIP_PROXY", "http://127.0.0.1:9");
            c.env("FTP_PROXY", "http://127.0.0.1:9");
            c.env("SOCKS_PROXY", "http://127.0.0.1:9");
        }
        c
    } else {
        let mut c = Command::new("sh");
        c.args(["-c", command]);
        c
    };

    #[cfg(unix)]
    cmd.process_group(0);
    if let Some(path) = env_path::enriched_path() {
        cmd.env("PATH", path);
    }
    cmd.current_dir(workspace_root)
        .stdin(if with_stdin {
            Stdio::piped()
        } else {
            Stdio::null()
        })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    cmd
}

fn spawn_pipe_reader<R>(
    mut reader: R,
    tx: tokio::sync::mpsc::UnboundedSender<String>,
) -> JoinHandle<Vec<u8>>
where
    R: AsyncRead + Unpin + Send + 'static,
{
    tokio::spawn(async move {
        let mut all = Vec::new();
        let mut chunk = [0u8; 2048];
        loop {
            match reader.read(&mut chunk).await {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    if all.len() < MAX_CAPTURE_BYTES {
                        let room = MAX_CAPTURE_BYTES - all.len();
                        all.extend_from_slice(&chunk[..n.min(room)]);
                    }
                    let text = ansi::strip_ansi_codes(&String::from_utf8_lossy(&chunk[..n]));
                    if !text.is_empty() {
                        let _ = tx.send(text);
                    }
                }
            }
        }
        all
    })
}

async fn collect_pipe(task: Option<JoinHandle<Vec<u8>>>) -> Vec<u8> {
    let Some(mut handle) = task else {
        return Vec::new();
    };
    match tokio::time::timeout(PIPE_DRAIN_TIMEOUT, &mut handle).await {
        Ok(Ok(bytes)) => bytes,
        Ok(Err(_)) => Vec::new(),
        Err(_) => {
            handle.abort();
            Vec::new()
        }
    }
}

async fn terminate_child(
    child: &mut tokio::process::Child,
    stdout_task: Option<JoinHandle<Vec<u8>>>,
    stderr_task: Option<JoinHandle<Vec<u8>>>,
) {
    if let Some(pid) = child.id() {
        #[cfg(unix)]
        {
            let pgid = format!("-{pid}");
            let _ = Command::new("kill").args(["-TERM", &pgid]).status().await;
            tokio::time::sleep(Duration::from_millis(120)).await;
            let _ = Command::new("kill").args(["-KILL", &pgid]).status().await;
        }
        #[cfg(windows)]
        {
            let _ = Command::new("taskkill")
                .args(["/PID", &pid.to_string(), "/T", "/F"])
                .status()
                .await;
        }
    }
    let _ = child.kill().await;
    let _ = child.wait().await;
    if let Some(handle) = stdout_task {
        handle.abort();
    }
    if let Some(handle) = stderr_task {
        handle.abort();
    }
}

fn cancelled_result() -> CommandResult {
    CommandResult {
        exit_code: -1,
        output: "Command cancelled by user".to_string(),
        timed_out: false,
        cancelled: true,
        detected_ports: Vec::new(),
    }
}

fn format_output(stdout_bytes: &[u8], stderr_bytes: &[u8]) -> String {
    let mut combined = String::new();
    let stdout = ansi::strip_ansi_codes(&String::from_utf8_lossy(stdout_bytes));
    let stderr = ansi::strip_ansi_codes(&String::from_utf8_lossy(stderr_bytes));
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
        let mut end = MAX_OUTPUT_CHARS;
        while !combined.is_char_boundary(end) {
            end -= 1;
        }
        combined.truncate(end);
        combined.push_str("\n... [output truncated]");
    }
    combined
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Instant;

    #[tokio::test]
    async fn runs_simple_command_successfully() {
        let dir = std::env::temp_dir();
        let res = run_workspace_command(&dir, "echo tnexus-ok", 10)
            .await
            .expect("command should run");
        assert_eq!(res.exit_code, 0);
        assert!(!res.timed_out);
        assert!(!res.cancelled);
        assert!(res.output.contains("tnexus-ok"));
    }

    #[tokio::test]
    async fn cancels_running_command_promptly() {
        let dir = std::env::temp_dir();
        let token = CancellationToken::new();
        let trigger = token.clone();
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(120)).await;
            trigger.cancel();
        });

        let long_cmd = if cfg!(target_os = "windows") {
            "ping -n 30 127.0.0.1"
        } else {
            "sleep 30"
        };

        let start = Instant::now();
        let res = run_workspace_command_cancellable(&dir, long_cmd, 30, token)
            .await
            .expect("cancellable command should return ok");
        assert!(res.cancelled);
        assert!(!res.timed_out);
        assert!(start.elapsed() < Duration::from_secs(3));
    }

    #[tokio::test]
    async fn pipes_interactive_stdin_to_child_process() {
        if cfg!(target_os = "windows") {
            return;
        }
        let dir = std::env::temp_dir();
        let res = run_workspace_command_with_input(
            &dir,
            "read answer; echo \"reply:$answer\"",
            Some("yes-tnexus\n"),
            10,
            CancellationToken::new(),
        )
        .await
        .expect("interactive command should run");
        assert_eq!(res.exit_code, 0);
        assert!(res.output.contains("reply:yes-tnexus"));
    }
}
