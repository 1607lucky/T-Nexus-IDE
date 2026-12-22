use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use anyhow::{bail, Context, Result};

use crate::paths::tnexus_home;
use crate::update::{StagedUpdate, UpdateApplyResult};

pub struct InstallInfo {
    pub install_dir: Option<PathBuf>,
    pub mode: String,
    pub can_self_upgrade: bool,
}

pub fn detect_install() -> InstallInfo {
    if let Ok(raw) = std::env::var("TNEXUS_INSTALL_DIR") {
        let trimmed = raw.trim();
        if !trimmed.is_empty() {
            let dir = PathBuf::from(trimmed);
            let portable = layout_valid(&dir);
            return InstallInfo {
                install_dir: Some(dir),
                mode: if portable {
                    "portable".into()
                } else {
                    "custom".into()
                },
                can_self_upgrade: portable,
            };
        }
    }
    let Some(exe) = std::env::current_exe().ok() else {
        return InstallInfo {
            install_dir: None,
            mode: "development".into(),
            can_self_upgrade: false,
        };
    };
    let exe = exe.canonicalize().unwrap_or(exe);
    let Some(parent) = exe.parent() else {
        return InstallInfo {
            install_dir: None,
            mode: "development".into(),
            can_self_upgrade: false,
        };
    };
    if parent.file_name().is_some_and(|name| name == "bin") {
        if let Some(root) = parent.parent() {
            if layout_valid(root) {
                return portable(root.to_path_buf());
            }
        }
    }
    if layout_valid(parent) {
        return portable(parent.to_path_buf());
    }
    InstallInfo {
        install_dir: Some(parent.to_path_buf()),
        mode: "development".into(),
        can_self_upgrade: false,
    }
}

fn portable(dir: PathBuf) -> InstallInfo {
    InstallInfo {
        install_dir: Some(dir),
        mode: "portable".into(),
        can_self_upgrade: true,
    }
}

fn layout_valid(dir: &Path) -> bool {
    dir.join("web-dist").is_dir()
        || dir.join("VERSION").is_file()
        || dir.join("deploy.json").is_file()
}

pub fn staged_layout_valid(dir: &Path) -> bool {
    let (web, daemon) = if cfg!(windows) {
        ("bin/tnexus-web.exe", "bin/tnexus-daemon.exe")
    } else {
        ("bin/tnexus-web", "bin/tnexus-daemon")
    };
    dir.join(web).is_file() && dir.join(daemon).is_file()
}

pub fn apply_staged(staged: &StagedUpdate, restart: bool) -> Result<UpdateApplyResult> {
    let staged_dir = PathBuf::from(&staged.staged_dir);
    if !staged_layout_valid(&staged_dir) {
        bail!("升级暂存目录无效，请重新下载更新");
    }
    let install = detect_install();
    let Some(install_dir) = install.install_dir.filter(|_| install.can_self_upgrade) else {
        bail!("当前为开发/源码模式，无法原地自升级；请使用 ./scripts/deploy-web.sh --upgrade 或打开 Release 页面下载");
    };
    if install_dir == staged_dir {
        bail!("安装目录与暂存目录相同，拒绝覆盖");
    }
    if restart {
        let script = write_apply_script(staged, &install_dir)?;
        spawn_script(&script)?;
        return Ok(UpdateApplyResult {
            ok: true,
            version: staged.version.clone(),
            restarting: true,
            install_dir: install_dir.display().to_string(),
            message: format!("升级包已就绪，正在重启并应用 {}", staged.version),
        });
    }
    apply_sync(&staged_dir, &install_dir)?;
    Ok(UpdateApplyResult {
        ok: true,
        version: staged.version.clone(),
        restarting: false,
        install_dir: install_dir.display().to_string(),
        message: format!("升级文件已替换，重启后生效 ({})", staged.version),
    })
}

fn apply_sync(staged_dir: &Path, install_dir: &Path) -> Result<()> {
    let parent = install_dir.parent().context("安装目录缺少父目录")?;
    let name = install_dir
        .file_name()
        .and_then(|n| n.to_str())
        .context("安装目录名称无效")?;
    let new_dir = parent.join(format!("{name}.new"));
    let backup_dir = parent.join(format!("{name}.backup"));
    let _ = fs::remove_dir_all(&new_dir);
    let _ = fs::remove_dir_all(&backup_dir);
    copy_dir_all(staged_dir, &new_dir).context("copy staged update")?;
    if install_dir.exists() {
        fs::rename(install_dir, &backup_dir).context("backup existing install")?;
    }
    if let Err(err) = fs::rename(&new_dir, install_dir) {
        let _ = fs::rename(&backup_dir, install_dir);
        return Err(err).context("swap new install into place");
    }
    let _ = fs::remove_dir_all(&new_dir);
    let _ = fs::remove_dir_all(staged_dir);
    Ok(())
}

fn copy_dir_all(src: &Path, dst: &Path) -> Result<()> {
    fs::create_dir_all(dst)?;
    for entry in fs::read_dir(src)? {
        let entry = entry?;
        let ty = entry.file_type()?;
        let target = dst.join(entry.file_name());
        if ty.is_dir() {
            copy_dir_all(&entry.path(), &target)?;
        } else {
            fs::copy(entry.path(), &target)?;
        }
    }
    Ok(())
}

fn write_apply_script(staged: &StagedUpdate, install_dir: &Path) -> Result<PathBuf> {
    let dir = tnexus_home().join("updates");
    fs::create_dir_all(&dir)?;
    let pid = std::process::id();
    let port = std::env::var("TNEXUS_WEB_PORT").ok();
    #[cfg(windows)]
    let (name, body) = (
        format!("apply-{}.ps1", staged.version),
        windows_script(staged, install_dir, pid, port.as_deref()),
    );
    #[cfg(not(windows))]
    let (name, body) = (
        format!("apply-{}.sh", staged.version),
        unix_script(staged, install_dir, pid, port.as_deref()),
    );
    let path = dir.join(name);
    fs::write(&path, body).with_context(|| format!("write {}", path.display()))?;
    #[cfg(not(windows))]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&path, fs::Permissions::from_mode(0o755))?;
    }
    Ok(path)
}

fn spawn_script(script: &Path) -> Result<()> {
    #[cfg(windows)]
    let mut cmd = {
        let mut c = Command::new("powershell");
        c.args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-File"])
            .arg(script);
        c
    };
    #[cfg(not(windows))]
    let mut cmd = {
        let mut c = Command::new("sh");
        c.arg(script);
        c
    };
    // Neutral working directory: if the script's cwd sits inside the install
    // dir, `mv INSTALL BACKUP` fails with EBUSY/EPERM on macOS and the update
    // silently rolls back forever. Run from HOME instead.
    if let Some(home) = std::env::var("HOME")
        .ok()
        .or_else(|| std::env::var("USERPROFILE").ok())
        .map(PathBuf::from)
    {
        cmd.current_dir(home);
    }
    cmd.stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .with_context(|| format!("spawn update script {}", script.display()))?;
    Ok(())
}

#[cfg(not(windows))]
fn unix_script(staged: &StagedUpdate, install_dir: &Path, pid: u32, port: Option<&str>) -> String {
    let install = sh_quote(&install_dir.display().to_string());
    let stage = sh_quote(&staged.staged_dir);
    let version = sh_quote(&staged.version);
    let port_line = port
        .map(|p| format!("export TNEXUS_WEB_PORT={}\n", sh_quote(p)))
        .unwrap_or_default();
    format!(
        r#"#!/bin/sh
set -eu
cd /
LOG="$HOME/.t-nexus/update-apply.log"
exec >> "$LOG" 2>&1
echo "[$(date '+%Y-%m-%d %H:%M:%S')] applying update {version} (pid {pid})"
{port_line}INSTALL={install}
STAGE={stage}
NEW="${{INSTALL}}.new"
BACKUP="${{INSTALL}}.backup"
# Wait for the OLD web process; give it at most 30s before proceeding anyway.
i=0
while kill -0 {pid} 2>/dev/null && [ "$i" -lt 150 ]; do sleep 0.2; i=$((i+1)); done
if kill -0 {pid} 2>/dev/null; then
  echo "old process still alive after 30s, killing it"
  kill {pid} 2>/dev/null || true
  sleep 1
fi
DAEMON_PID_FILE="$HOME/.t-nexus/web-daemon.pid"
if [ -f "$DAEMON_PID_FILE" ]; then
  kill "$(cat "$DAEMON_PID_FILE")" 2>/dev/null || true
  rm -f "$DAEMON_PID_FILE"
fi
rm -f "$HOME/.t-nexus/web-daemon.port"
rm -rf "$NEW" "$BACKUP"
cp -R "$STAGE" "$NEW"
if [ -d "$INSTALL" ]; then mv "$INSTALL" "$BACKUP"; fi
if mv "$NEW" "$INSTALL"; then
  rm -rf "$STAGE"
  cd "$INSTALL"
  TNEXUS_WEB_DIST="$INSTALL/web-dist" nohup "$INSTALL/bin/tnexus-web" >> "$HOME/.t-nexus/web.log" 2>&1 &
  echo $! > "$HOME/.t-nexus/web.pid"
  echo "applied {version}"
else
  echo "swap failed; rolling back"
  if [ -d "$BACKUP" ] && [ ! -d "$INSTALL" ]; then mv "$BACKUP" "$INSTALL"; fi
  cd "$INSTALL" && TNEXUS_WEB_DIST="$INSTALL/web-dist" nohup "$INSTALL/bin/tnexus-web" >> "$HOME/.t-nexus/web.log" 2>&1 &
fi
"#
    )
}

#[cfg(windows)]
fn windows_script(
    staged: &StagedUpdate,
    install_dir: &Path,
    pid: u32,
    port: Option<&str>,
) -> String {
    let install = ps_quote(&install_dir.display().to_string());
    let stage = ps_quote(&staged.staged_dir);
    let version = ps_quote(&staged.version);
    let port_line = port
        .map(|p| format!("$env:TNEXUS_WEB_PORT = '{}'", ps_quote(p)))
        .unwrap_or_default();
    format!(
        r#"$ErrorActionPreference = 'Continue'
cd $env:USERPROFILE
$log = Join-Path $env:USERPROFILE '.t-nexus\update-apply.log'
try {{ Start-Transcript -Path $log -Append | Out-Null }} catch {{}}
Write-Output "applying update {version} (pid {pid})"
try {{ Wait-Process -Id {pid} -Timeout 30 -ErrorAction SilentlyContinue }} catch {{}}
{port_line}
$daemonPidFile = Join-Path $env:USERPROFILE '.t-nexus\web-daemon.pid'
if (Test-Path $daemonPidFile) {{
  try {{ Stop-Process -Id (Get-Content $daemonPidFile) -Force -ErrorAction SilentlyContinue }} catch {{}}
  Remove-Item $daemonPidFile -Force -ErrorAction SilentlyContinue
}}
Remove-Item (Join-Path $env:USERPROFILE '.t-nexus\web-daemon.port') -Force -ErrorAction SilentlyContinue
$install = '{install}'
$stage = '{stage}'
$new = "$install.new"
$backup = "$install.backup"
Remove-Item $new,$backup -Recurse -Force -ErrorAction SilentlyContinue
Copy-Item $stage $new -Recurse -Force
$moved = $false
if (Test-Path $install) {{ Move-Item $install $backup -Force; $moved = $true }}
try {{
  Move-Item $new $install -Force
  Remove-Item $stage -Recurse -Force -ErrorAction SilentlyContinue
  $env:TNEXUS_WEB_DIST = Join-Path $install 'web-dist'
  Start-Process -FilePath (Join-Path $install 'bin\tnexus-web.exe') -WorkingDirectory $install
  Write-Output "applied {version}"
}} catch {{
  Write-Output "swap failed: $_"
  if ($moved -and -not (Test-Path $install)) {{ Move-Item $backup $install -Force }}
  $env:TNEXUS_WEB_DIST = Join-Path $install 'web-dist'
  Start-Process -FilePath (Join-Path $install 'bin\tnexus-web.exe') -WorkingDirectory $install
}}
try {{ Stop-Transcript | Out-Null }} catch {{}}
"#
    )
}

#[cfg(not(windows))]
fn sh_quote(value: &str) -> String {
    format!("'{}'", value.replace('\'', "'\\''"))
}

#[cfg(windows)]
fn ps_quote(value: &str) -> String {
    value.replace('\'', "''")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_staged_layout_requirement() {
        let dir = std::env::temp_dir().join(format!("tnexus-stage-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("bin")).expect("mkdir");
        assert!(!staged_layout_valid(&dir));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn copy_dir_all_copies_nested_files() {
        let base = std::env::temp_dir().join(format!("tnexus-copy-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        fs::create_dir_all(base.join("src/bin")).expect("mkdir");
        fs::write(base.join("src/bin/a.txt"), "hello").expect("write");
        copy_dir_all(&base.join("src"), &base.join("dst")).expect("copy");
        assert_eq!(
            fs::read_to_string(base.join("dst/bin/a.txt")).expect("read"),
            "hello"
        );
        let _ = fs::remove_dir_all(&base);
    }
}
