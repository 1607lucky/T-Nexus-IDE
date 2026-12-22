use std::io::Read;
use std::path::Path;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use anyhow::{anyhow, Context, Result};
use serde::Serialize;

const MAX_DIFF_BYTES: usize = 12_000;
const MAX_EXEC_BYTES: usize = 16_384;
const QUICK_CMD_TIMEOUT: Duration = Duration::from_secs(60);

#[derive(Debug, Clone, Serialize)]
pub struct GitFileChange {
    pub path: String,
    pub status: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct GitStatusInfo {
    pub is_repo: bool,
    pub branch: String,
    pub branches: Vec<String>,
    pub files: Vec<GitFileChange>,
    pub is_worktree: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct GitFileDiff {
    pub file_path: String,
    pub original: String,
    pub modified: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct QuickExecResult {
    pub exit_code: i32,
    pub stdout: String,
    pub stderr: String,
    pub duration_ms: u64,
}

pub fn git_status(root: &Path) -> GitStatusInfo {
    let Ok(branch_out) = run_git(root, &["rev-parse", "--abbrev-ref", "HEAD"]) else {
        return empty_status();
    };
    let branch = branch_out.trim().to_string();
    let branches = run_git(root, &["branch", "--format=%(refname:short)"])
        .unwrap_or_default()
        .lines()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned)
        .collect();
    let files = parse_porcelain(
        &run_git(
            root,
            &["-c", "core.quotepath=false", "status", "--porcelain"],
        )
        .unwrap_or_default(),
    );
    let is_worktree = root.join(".git").is_file();
    GitStatusInfo {
        is_repo: true,
        branch,
        branches,
        files,
        is_worktree,
    }
}

pub fn git_file_diff(root: &Path, rel_path: &str) -> Result<GitFileDiff> {
    let clean = rel_path.trim().trim_start_matches("./");
    if clean.is_empty() || clean.contains("..") || Path::new(clean).is_absolute() {
        return Err(anyhow!("无效的相对路径"));
    }
    let spec = format!("HEAD:{clean}");
    let original = run_git(root, &["show", &spec]).unwrap_or_default();
    let full = root.join(clean);
    let modified = std::fs::read_to_string(&full).unwrap_or_default();
    Ok(GitFileDiff {
        file_path: clean.to_string(),
        original,
        modified,
    })
}

pub fn git_commit(root: &Path, message: &str) -> Result<String> {
    let msg = message.trim();
    if msg.is_empty() {
        return Err(anyhow!("提交说明不能为空"));
    }
    run_git(root, &["add", "-A"]).context("git add 失败")?;
    let out = run_git(root, &["commit", "-m", msg]).context("git commit 失败")?;
    let first = out.lines().next().unwrap_or("提交成功").trim();
    Ok(first.to_string())
}

pub fn git_checkout(root: &Path, branch: &str, create: bool) -> Result<GitStatusInfo> {
    let target = branch.trim();
    if target.is_empty() || target.starts_with('-') || target.contains(char::is_whitespace) {
        return Err(anyhow!("分支名称不合法"));
    }
    let args: Vec<&str> = if create {
        vec!["checkout", "-b", target]
    } else {
        vec!["checkout", target]
    };
    run_git(root, &args).context("切换分支失败")?;
    Ok(git_status(root))
}

pub fn git_merge_worktree(worktree_root: &Path) -> Result<String> {
    if !worktree_root.join(".git").is_file() {
        return Err(anyhow!("当前目录不是 Git Worktree"));
    }
    let st = git_status(worktree_root);
    if !st.files.is_empty() {
        return Err(anyhow!("请先提交当前 Worktree 的未提交改动后再合并"));
    }
    let common_raw = run_git(worktree_root, &["rev-parse", "--git-common-dir"])?;
    let common_path = Path::new(common_raw.trim());
    let common_abs = if common_path.is_absolute() {
        common_path.to_path_buf()
    } else {
        worktree_root.join(common_path)
    };
    let main_repo = common_abs
        .parent()
        .context("无法定位主仓库目录")?
        .to_path_buf();
    let out = run_git(&main_repo, &["merge", "--no-edit", &st.branch])
        .with_context(|| format!("合并分支 {} 回主仓库失败", st.branch))?;
    let summary = out.lines().next().unwrap_or("合并完成").trim();
    Ok(format!("已将 {} 合并到主仓库：{summary}", st.branch))
}

pub fn git_context_snapshot(root: &Path) -> Option<String> {
    let status = git_status(root);
    if !status.is_repo {
        return None;
    }
    let log = run_git(root, &["log", "-n", "5", "--oneline"]).unwrap_or_default();
    let diff = run_git(root, &["diff", "--no-color"]).unwrap_or_default();
    let staged = run_git(root, &["diff", "--cached", "--no-color"]).unwrap_or_default();
    let files_text = status
        .files
        .iter()
        .take(40)
        .map(|f| format!("{} {}", f.status, f.path))
        .collect::<Vec<_>>()
        .join("\n");
    let combined_diff = truncate_bytes(&format!("{staged}\n{diff}"), MAX_DIFF_BYTES);
    Some(format!(
        "Git Branch: {}\nRecent commits:\n{}\nChanged files:\n{}\nDiff:\n{}",
        status.branch,
        log.trim(),
        if files_text.is_empty() {
            "(clean)"
        } else {
            &files_text
        },
        combined_diff.trim()
    ))
}

pub fn run_quick_command(root: &Path, command: &str) -> Result<QuickExecResult> {
    let cmd = command.trim();
    if cmd.is_empty() {
        return Err(anyhow!("命令不能为空"));
    }
    let started = Instant::now();
    let mut builder = if cfg!(target_os = "windows") {
        let mut c = Command::new("cmd");
        c.args(["/C", cmd]);
        c
    } else {
        let mut c = Command::new("sh");
        c.args(["-c", cmd]);
        c
    };
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        builder.process_group(0);
    }
    let mut child = builder
        .current_dir(root)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .context("执行命令失败")?;
    let out_handle = child.stdout.take().map(spawn_bounded_read);
    let err_handle = child.stderr.take().map(spawn_bounded_read);

    let mut exit_code = -1;
    let mut timed_out = false;
    loop {
        if let Some(status) = child.try_wait().context("等待命令状态失败")? {
            exit_code = status.code().unwrap_or(-1);
            break;
        }
        if started.elapsed() >= QUICK_CMD_TIMEOUT {
            timed_out = true;
            kill_quick_child(&mut child);
            break;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    let stdout_raw = out_handle.and_then(|h| h.join().ok()).unwrap_or_default();
    let mut stderr_raw = err_handle.and_then(|h| h.join().ok()).unwrap_or_default();
    if timed_out {
        if !stderr_raw.is_empty() {
            stderr_raw.push('\n');
        }
        stderr_raw.push_str(&format!(
            "命令执行超时（超过 {}s 已自动终止）",
            QUICK_CMD_TIMEOUT.as_secs()
        ));
    }
    Ok(QuickExecResult {
        exit_code,
        stdout: truncate_bytes(&stdout_raw, MAX_EXEC_BYTES),
        stderr: truncate_bytes(&stderr_raw, MAX_EXEC_BYTES),
        duration_ms: started.elapsed().as_millis() as u64,
    })
}

fn spawn_bounded_read<R: Read + Send + 'static>(mut reader: R) -> std::thread::JoinHandle<String> {
    std::thread::spawn(move || {
        let mut out = Vec::new();
        let mut buf = [0u8; 2048];
        let limit = MAX_EXEC_BYTES * 2;
        while let Ok(n) = reader.read(&mut buf) {
            if n == 0 {
                break;
            }
            if out.len() < limit {
                let room = limit - out.len();
                out.extend_from_slice(&buf[..n.min(room)]);
            }
        }
        String::from_utf8_lossy(&out).to_string()
    })
}

fn kill_quick_child(child: &mut std::process::Child) {
    let pid = child.id();
    #[cfg(unix)]
    {
        let pgid = format!("-{pid}");
        let _ = Command::new("kill").args(["-KILL", &pgid]).status();
    }
    #[cfg(windows)]
    {
        let _ = Command::new("taskkill")
            .args(["/PID", &pid.to_string(), "/T", "/F"])
            .status();
    }
    let _ = child.kill();
    let _ = child.wait();
}

fn empty_status() -> GitStatusInfo {
    GitStatusInfo {
        is_repo: false,
        branch: String::new(),
        branches: vec![],
        files: vec![],
        is_worktree: false,
    }
}

fn parse_porcelain(raw: &str) -> Vec<GitFileChange> {
    raw.lines()
        .filter_map(|line| {
            if line.len() < 4 {
                return None;
            }
            let code = line[..2].trim();
            let path = line[3..].trim().trim_matches('"');
            let path = path.rsplit(" -> ").next().unwrap_or(path);
            let status = if code.contains('?') {
                "?"
            } else if code.contains('A') {
                "A"
            } else if code.contains('D') {
                "D"
            } else {
                "M"
            };
            Some(GitFileChange {
                path: path.to_string(),
                status: status.to_string(),
            })
        })
        .take(100)
        .collect()
}

fn run_git(root: &Path, args: &[&str]) -> Result<String> {
    let output = Command::new("git")
        .args(args)
        .current_dir(root)
        .output()
        .context("调用 git 失败")?;
    if !output.status.success() {
        let err = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(anyhow!(if err.is_empty() {
            "git 命令执行失败".to_string()
        } else {
            err
        }));
    }
    Ok(String::from_utf8_lossy(&output.stdout).to_string())
}

fn truncate_bytes(s: &str, max: usize) -> String {
    if s.len() <= max {
        return s.to_string();
    }
    let mut end = max;
    while end > 0 && !s.is_char_boundary(end) {
        end -= 1;
    }
    format!("{}\n...(输出已截断)", &s[..end])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_porcelain_statuses() {
        let parsed = parse_porcelain(" M src/main.rs\n?? new.txt\nA  added.rs\n D gone.rs\n");
        assert_eq!(parsed.len(), 4);
        assert_eq!(parsed[0].status, "M");
        assert_eq!(parsed[1].status, "?");
        assert_eq!(parsed[2].status, "A");
        assert_eq!(parsed[3].status, "D");
    }
}
