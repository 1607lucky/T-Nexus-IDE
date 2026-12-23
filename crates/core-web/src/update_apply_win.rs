use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use anyhow::{Context, Result};

use crate::paths::tnexus_home;
use crate::update::StagedUpdate;

pub fn write_and_spawn(staged: &StagedUpdate, install_dir: &Path) -> Result<()> {
    let script = write_apply_script(staged, install_dir)?;
    spawn_script(&script)
}

fn write_apply_script(staged: &StagedUpdate, install_dir: &Path) -> Result<PathBuf> {
    let dir = tnexus_home().join("updates");
    fs::create_dir_all(&dir)?;
    let pid = std::process::id();
    let port = std::env::var("TNEXUS_WEB_PORT").ok();
    let path = dir.join(format!("apply-{}.ps1", staged.version));
    let body = windows_script(staged, install_dir, pid, port.as_deref());
    fs::write(&path, body).with_context(|| format!("write {}", path.display()))?;
    Ok(path)
}

fn spawn_script(script: &Path) -> Result<()> {
    let mut cmd = Command::new("powershell");
    cmd.args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-File"])
        .arg(script);
    if let Some(home) = std::env::var("USERPROFILE").ok().map(PathBuf::from) {
        cmd.current_dir(home);
    }
    cmd.stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .with_context(|| format!("spawn update script {}", script.display()))?;
    Ok(())
}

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

fn ps_quote(value: &str) -> String {
    value.replace('\'', "''")
}
