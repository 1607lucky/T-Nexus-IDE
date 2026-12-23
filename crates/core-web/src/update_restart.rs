use std::fs::OpenOptions;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use tokio::sync::Notify;
use tracing::{error, info, warn};

use crate::paths::tnexus_home;

#[derive(Debug, Clone)]
pub struct RestartPlan {
    pub install_dir: PathBuf,
    pub backup_dir: PathBuf,
    pub version: String,
}

static SHUTTING_DOWN: AtomicBool = AtomicBool::new(false);
static RESTART_PLAN: OnceLock<Mutex<Option<RestartPlan>>> = OnceLock::new();
static SHUTDOWN_NOTIFY: OnceLock<Notify> = OnceLock::new();
static FORCE_SHUTDOWN_NOTIFY: OnceLock<Notify> = OnceLock::new();

fn plan_slot() -> &'static Mutex<Option<RestartPlan>> {
    RESTART_PLAN.get_or_init(|| Mutex::new(None))
}

fn shutdown_notify() -> &'static Notify {
    SHUTDOWN_NOTIFY.get_or_init(Notify::new)
}

fn force_shutdown_notify() -> &'static Notify {
    FORCE_SHUTDOWN_NOTIFY.get_or_init(Notify::new)
}

/// Returns `true` once an in-app update has initiated server shutdown.
/// Background tasks (like the daemon reconnect forwarder) must stop
/// spawning new child processes when this is set.
pub fn is_shutting_down() -> bool {
    SHUTTING_DOWN.load(Ordering::Acquire)
}

/// Schedules a graceful HTTP server shutdown followed by an in-place
/// `exec` of the newly installed `tnexus-web` binary (Unix).
pub fn schedule_restart(plan: RestartPlan) {
    append_apply_log(&format!(
        "scheduled restart for {} (install={})",
        plan.version,
        plan.install_dir.display()
    ));
    if let Ok(mut guard) = plan_slot().lock() {
        *guard = Some(plan);
    }
    if std::env::var("TNEXUS_UPDATE_NO_EXIT").ok().as_deref() == Some("1") {
        append_apply_log("TNEXUS_UPDATE_NO_EXIT=1; skipping restart");
        return;
    }
    tokio::spawn(async move {
        // Give the HTTP response a brief window to flush to the client.
        tokio::time::sleep(Duration::from_millis(250)).await;
        SHUTTING_DOWN.store(true, Ordering::Release);
        shutdown_notify().notify_waiters();
        // Do not let long-lived WebSocket connections block restart forever.
        tokio::time::sleep(Duration::from_millis(1500)).await;
        force_shutdown_notify().notify_waiters();
    });
}

pub async fn wait_for_shutdown() {
    if is_shutting_down() {
        return;
    }
    shutdown_notify().notified().await;
}

pub async fn wait_for_force_shutdown() {
    force_shutdown_notify().notified().await;
}

/// Called right after `axum::serve` exits and the listening socket is dropped.
/// Stops the old `tnexus-daemon` and `exec`s the newly installed `tnexus-web`.
pub fn finish_restart_if_pending() {
    let plan = plan_slot().lock().ok().and_then(|mut guard| guard.take());
    let Some(plan) = plan else {
        return;
    };
    if std::env::var("TNEXUS_UPDATE_NO_EXIT").ok().as_deref() == Some("1") {
        return;
    }
    stop_old_daemon();
    #[cfg(not(windows))]
    exec_or_rollback(&plan);
    #[cfg(windows)]
    {
        let _ = plan;
    }
}

pub fn append_apply_log(message: &str) {
    info!("update-apply: {message}");
    let dir = tnexus_home();
    let _ = std::fs::create_dir_all(&dir);
    let path = dir.join("update-apply.log");
    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    if let Ok(mut file) = OpenOptions::new().create(true).append(true).open(path) {
        let _ = writeln!(file, "[{ts}] {message}");
    }
}

fn stop_old_daemon() {
    let home = tnexus_home();
    let port_file = home.join("web-daemon.port");
    let pid_file = home.join("web-daemon.pid");
    // Remove port file first so the restarted host cannot connect to a dying daemon.
    let _ = std::fs::remove_file(&port_file);
    let pid = std::fs::read_to_string(&pid_file)
        .ok()
        .and_then(|raw| raw.trim().parse::<u32>().ok())
        .filter(|&pid| pid > 1 && pid != std::process::id());
    let _ = std::fs::remove_file(&pid_file);
    let Some(pid) = pid else {
        return;
    };
    append_apply_log(&format!("stopping old daemon pid {pid}"));
    terminate_pid(pid);
}

#[cfg(not(windows))]
fn terminate_pid(pid: u32) {
    use std::process::{Command, Stdio};

    let pid_str = pid.to_string();
    let _ = Command::new("kill")
        .args(["-TERM", &pid_str])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();
    for _ in 0..20 {
        let alive = Command::new("kill")
            .args(["-0", &pid_str])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .is_ok_and(|s| s.success());
        if !alive {
            return;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    warn!("old daemon pid {pid} did not exit after SIGTERM; sending SIGKILL");
    let _ = Command::new("kill")
        .args(["-KILL", &pid_str])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();
    std::thread::sleep(Duration::from_millis(200));
}

#[cfg(windows)]
fn terminate_pid(_pid: u32) {}

#[cfg(not(windows))]
fn exec_or_rollback(plan: &RestartPlan) {
    let err = exec_binary(&plan.install_dir);
    error!("exec new tnexus-web failed: {err:#}");
    append_apply_log(&format!(
        "exec failed for {}: {err}; attempting rollback",
        plan.version
    ));
    if rollback_install(&plan.install_dir, &plan.backup_dir) {
        append_apply_log("rollback succeeded; re-execing previous binary");
        let fallback_err = exec_binary(&plan.install_dir);
        error!("exec rolled-back tnexus-web failed: {fallback_err:#}");
        append_apply_log(&format!("rollback exec failed: {fallback_err}"));
    } else {
        append_apply_log("rollback failed; exiting so supervisor can recover");
    }
    std::process::exit(1);
}

#[cfg(not(windows))]
fn exec_binary(install_dir: &Path) -> std::io::Error {
    use std::os::unix::process::CommandExt;
    use std::process::Command;

    let exe = install_dir.join("bin/tnexus-web");
    let args: Vec<std::ffi::OsString> = std::env::args_os().skip(1).collect();
    append_apply_log(&format!("exec {}", exe.display()));
    let mut cmd = Command::new(&exe);
    cmd.args(args)
        .current_dir(install_dir)
        .env("TNEXUS_WEB_DIST", install_dir.join("web-dist"))
        .env_remove("TNEXUS_DAEMON_BIN");
    cmd.exec()
}

#[cfg(not(windows))]
fn rollback_install(install_dir: &Path, backup_dir: &Path) -> bool {
    if !backup_dir.is_dir() {
        return false;
    }
    let broken = install_dir.with_extension("broken");
    let _ = std::fs::remove_dir_all(&broken);
    if install_dir.exists() && std::fs::rename(install_dir, &broken).is_err() {
        return false;
    }
    if std::fs::rename(backup_dir, install_dir).is_err() {
        let _ = std::fs::rename(&broken, install_dir);
        return false;
    }
    let _ = std::fs::remove_dir_all(&broken);
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(not(windows))]
    #[test]
    fn rollback_restores_backup_directory() {
        let base =
            std::env::temp_dir().join(format!("tnexus-rollback-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        let install = base.join("web-app");
        let backup = base.join("web-app.backup");
        std::fs::create_dir_all(&install).expect("mkdir install");
        std::fs::create_dir_all(&backup).expect("mkdir backup");
        std::fs::write(install.join("VERSION"), "0.1.15-bad").expect("write bad");
        std::fs::write(backup.join("VERSION"), "0.1.14-good").expect("write good");
        assert!(rollback_install(&install, &backup));
        assert_eq!(
            std::fs::read_to_string(install.join("VERSION")).expect("read"),
            "0.1.14-good"
        );
        assert!(!backup.exists());
        let _ = std::fs::remove_dir_all(&base);
    }
}
