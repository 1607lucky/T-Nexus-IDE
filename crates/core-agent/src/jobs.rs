use std::collections::HashMap;
use std::path::Path;
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

use anyhow::{bail, Context, Result};
use serde::Serialize;
use serde_json::Value;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWriteExt};
use tokio::process::{Child, ChildStdin, Command};
use tokio::sync::Mutex as AsyncMutex;

const MAX_JOB_OUTPUT: usize = 32_000;
const MAX_STORED_JOBS: usize = 30;
const DEFAULT_AWAIT_SECS: u64 = 3;
const MAX_AWAIT_SECS: u64 = 30;

#[derive(Debug, Clone, Serialize)]
pub struct JobSummary {
    pub id: String,
    pub command: String,
    pub cwd: String,
    pub started_at_ms: u64,
    pub running: bool,
    pub exit_code: Option<i32>,
    pub pid: Option<u32>,
    pub output: String,
}

struct Job {
    id: String,
    command: String,
    cwd: String,
    started_at_ms: u64,
    pid: Option<u32>,
    child: Child,
    stdin: Option<ChildStdin>,
    output: Arc<Mutex<String>>,
    exit_code: Option<i32>,
}

struct JobStore {
    jobs: AsyncMutex<HashMap<String, Job>>,
    seq: AtomicU64,
}

fn store() -> &'static JobStore {
    static STORE: OnceLock<JobStore> = OnceLock::new();
    STORE.get_or_init(|| JobStore {
        jobs: AsyncMutex::new(HashMap::new()),
        seq: AtomicU64::new(0),
    })
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// Starts a long-running workspace command and returns a job id.
pub async fn start_job(workspace_root: &Path, args: &Value) -> Result<String> {
    let command = args
        .get("command")
        .and_then(Value::as_str)
        .context("Missing `command`")?
        .to_string();
    let id = format!("job-{}", store().seq.fetch_add(1, Ordering::Relaxed) + 1);
    let mut cmd = if cfg!(target_os = "windows") {
        let mut c = Command::new("cmd");
        c.args(["/C", &command]);
        c
    } else {
        let mut c = Command::new("sh");
        c.args(["-c", &command]);
        c
    };
    #[cfg(unix)]
    cmd.process_group(0);
    if let Some(path) = tnexus_pty::enriched_path() {
        cmd.env("PATH", path);
    }
    let mut child = cmd
        .current_dir(workspace_root)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .with_context(|| format!("Failed to spawn background job: {command}"))?;
    let pid = child.id();
    let stdin = child.stdin.take();
    let output = Arc::new(Mutex::new(String::new()));
    if let Some(stdout) = child.stdout.take() {
        spawn_capture(stdout, Arc::clone(&output));
    }
    if let Some(stderr) = child.stderr.take() {
        spawn_capture(stderr, Arc::clone(&output));
    }
    {
        let mut jobs = store().jobs.lock().await;
        prune_finished_jobs(&mut jobs);
        jobs.insert(
            id.clone(),
            Job {
                id: id.clone(),
                command,
                cwd: workspace_root.display().to_string(),
                started_at_ms: now_ms(),
                pid,
                child,
                stdin,
                output,
                exit_code: None,
            },
        );
    }
    Ok(format!("Started background job {id}"))
}

pub async fn await_job(args: &Value) -> Result<String> {
    let id = args
        .get("job_id")
        .and_then(Value::as_str)
        .context("Missing `job_id`")?;
    let wait_secs = args
        .get("wait_secs")
        .or_else(|| args.get("timeout_secs"))
        .and_then(Value::as_u64)
        .unwrap_or(DEFAULT_AWAIT_SECS)
        .min(MAX_AWAIT_SECS);
    let deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(wait_secs);
    let mut initial_len: Option<usize> = None;
    loop {
        let (exit_code, out) = {
            let mut jobs = store().jobs.lock().await;
            let Some(job) = jobs.get_mut(id) else {
                bail!("Unknown job {id}");
            };
            refresh_status(job);
            let out = job.output.lock().map(|s| s.clone()).unwrap_or_default();
            (job.exit_code, out)
        };
        if let Some(code) = exit_code {
            return Ok(format!("Job {id} exited {code}\n{out}"));
        }
        let start_len = *initial_len.get_or_insert(out.len());
        if out.len() > start_len || tokio::time::Instant::now() >= deadline {
            return Ok(format!("Job {id} still running\n{out}"));
        }
        tokio::time::sleep(std::time::Duration::from_millis(150)).await;
    }
}

fn prune_finished_jobs(jobs: &mut HashMap<String, Job>) {
    if jobs.len() < MAX_STORED_JOBS {
        return;
    }
    let mut finished: Vec<(String, u64)> = jobs
        .values_mut()
        .filter_map(|job| {
            refresh_status(job);
            job.exit_code.map(|_| (job.id.clone(), job.started_at_ms))
        })
        .collect();
    finished.sort_by_key(|(_, started)| *started);
    let to_remove = jobs.len().saturating_sub(MAX_STORED_JOBS - 1);
    for (id, _) in finished.into_iter().take(to_remove) {
        jobs.remove(&id);
    }
}

pub async fn write_job_stdin(args: &Value) -> Result<String> {
    let id = args
        .get("job_id")
        .and_then(Value::as_str)
        .context("Missing `job_id`")?;
    let data = args.get("input").and_then(Value::as_str).unwrap_or("");
    let mut jobs = store().jobs.lock().await;
    let Some(job) = jobs.get_mut(id) else {
        bail!("Unknown job {id}");
    };
    let Some(stdin) = job.stdin.as_mut() else {
        bail!("Job {id} stdin is closed");
    };
    stdin.write_all(data.as_bytes()).await?;
    stdin.flush().await?;
    Ok(format!("Wrote {} bytes to {id}", data.len()))
}

pub async fn list_jobs() -> Vec<JobSummary> {
    let mut jobs = store().jobs.lock().await;
    let mut out = Vec::with_capacity(jobs.len());
    for job in jobs.values_mut() {
        refresh_status(job);
        let text = job.output.lock().map(|s| s.clone()).unwrap_or_default();
        out.push(JobSummary {
            id: job.id.clone(),
            command: job.command.clone(),
            cwd: job.cwd.clone(),
            started_at_ms: job.started_at_ms,
            running: job.exit_code.is_none(),
            exit_code: job.exit_code,
            pid: job.pid,
            output: text,
        });
    }
    out.sort_by_key(|j| {
        (
            std::cmp::Reverse(j.running),
            std::cmp::Reverse(j.started_at_ms),
        )
    });
    out
}

pub async fn kill_job(id: &str) -> Result<Vec<JobSummary>> {
    {
        let mut jobs = store().jobs.lock().await;
        let Some(job) = jobs.get_mut(id) else {
            bail!("Unknown job {id}");
        };
        terminate_job(job).await;
        job.exit_code = Some(-1);
        job.stdin = None;
    }
    Ok(list_jobs().await)
}

async fn terminate_job(job: &mut Job) {
    let Some(pid) = job.pid else {
        let _ = job.child.kill().await;
        let _ = job.child.wait().await;
        return;
    };
    #[cfg(unix)]
    {
        // The child was spawned in its own process group (pgid == pid), so
        // signalling -pid terminates the shell and every descendant it spawned.
        let pgid = format!("-{pid}");
        let _ = Command::new("kill").args(["-TERM", &pgid]).status().await;
        tokio::time::sleep(std::time::Duration::from_millis(150)).await;
        let _ = Command::new("kill").args(["-KILL", &pgid]).status().await;
    }
    #[cfg(windows)]
    {
        let _ = Command::new("taskkill")
            .args(["/PID", &pid.to_string(), "/T", "/F"])
            .status()
            .await;
    }
    let _ = job.child.kill().await;
    let _ = job.child.wait().await;
}

fn refresh_status(job: &mut Job) {
    if job.exit_code.is_some() {
        return;
    }
    if let Ok(Some(status)) = job.child.try_wait() {
        job.exit_code = Some(status.code().unwrap_or(-1));
        job.stdin = None;
    }
}

fn spawn_capture<R: AsyncRead + Unpin + Send + 'static>(mut pipe: R, output: Arc<Mutex<String>>) {
    tokio::spawn(async move {
        let mut buf = [0u8; 2048];
        loop {
            match pipe.read(&mut buf).await {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    let chunk = String::from_utf8_lossy(&buf[..n]);
                    if let Ok(mut guard) = output.lock() {
                        guard.push_str(&chunk);
                        if guard.len() > MAX_JOB_OUTPUT {
                            let excess = guard.len() - MAX_JOB_OUTPUT;
                            let mut cut = excess;
                            while cut < guard.len() && !guard.is_char_boundary(cut) {
                                cut += 1;
                            }
                            guard.drain(..cut);
                        }
                    }
                }
            }
        }
    });
}
