use std::process::Command;

use anyhow::{Context, Result};
use serde::Deserialize;

#[derive(Debug, Clone, Copy, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum DialogMode {
    File,
    Folder,
    Workspace,
    App,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DialogResult {
    Picked(String),
    Cancelled,
}

pub fn pick_native(
    mode: DialogMode,
    prompt: Option<&str>,
    default_dir: Option<&str>,
) -> Result<DialogResult> {
    #[cfg(target_os = "macos")]
    {
        pick_macos(mode, prompt, default_dir)
    }
    #[cfg(target_os = "linux")]
    {
        pick_linux(mode, prompt, default_dir)
    }
    #[cfg(target_os = "windows")]
    {
        pick_windows(mode, prompt, default_dir)
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux", target_os = "windows")))]
    {
        let _ = (mode, prompt, default_dir);
        anyhow::bail!("native file dialog is not supported on this platform")
    }
}

#[cfg(target_os = "macos")]
fn pick_macos(
    mode: DialogMode,
    prompt: Option<&str>,
    default_dir: Option<&str>,
) -> Result<DialogResult> {
    use std::path::PathBuf;
    let prompt_text = escape_applescript(prompt.unwrap_or(default_prompt(mode)));
    let resolved_dir = default_dir
        .filter(|dir| !dir.trim().is_empty() && PathBuf::from(dir).is_dir())
        .or_else(|| {
            (mode == DialogMode::App && PathBuf::from("/Applications").is_dir())
                .then_some("/Applications")
        });
    let location = resolved_dir
        .map(|dir| {
            format!(
                " default location (POSIX file \"{}\")",
                escape_applescript(dir)
            )
        })
        .unwrap_or_default();

    let chooser = match mode {
        DialogMode::Folder => format!("choose folder with prompt \"{prompt_text}\"{location}"),
        DialogMode::File => format!("choose file with prompt \"{prompt_text}\"{location}"),
        DialogMode::Workspace => format!(
            "choose file with prompt \"{prompt_text}\" of type {{\"code-workspace\"}}{location}"
        ),
        DialogMode::App => format!(
            "choose file with prompt \"{prompt_text}\" of type {{\"com.apple.application-bundle\", \"public.unix-executable\"}}{location}"
        ),
    };

    let script = format!("POSIX path of ({chooser})");
    let output = Command::new("osascript")
        .arg("-e")
        .arg(&script)
        .output()
        .context("launch macOS native dialog (osascript)")?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        if stderr.contains("-128") || stderr.to_lowercase().contains("cancel") {
            return Ok(DialogResult::Cancelled);
        }
        anyhow::bail!("native dialog failed: {}", stderr.trim());
    }

    let raw = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let trimmed = trim_trailing_slash(&raw);
    if trimmed.is_empty() {
        return Ok(DialogResult::Cancelled);
    }
    Ok(DialogResult::Picked(trimmed))
}

#[cfg(target_os = "linux")]
fn pick_linux(
    mode: DialogMode,
    prompt: Option<&str>,
    default_dir: Option<&str>,
) -> Result<DialogResult> {
    let title = prompt.unwrap_or(default_prompt(mode));
    let mut cmd = Command::new("zenity");
    cmd.arg("--file-selection").arg(format!("--title={title}"));
    if mode == DialogMode::Folder {
        cmd.arg("--directory");
    } else if mode == DialogMode::Workspace {
        cmd.arg("--file-filter=Workspace files | *.code-workspace");
    }
    if let Some(dir) = default_dir.filter(|d| !d.trim().is_empty()) {
        cmd.arg(format!("--filename={}/", dir.trim_end_matches('/')));
    }
    let output = cmd
        .output()
        .context("launch Linux native dialog (zenity)")?;
    if !output.status.success() {
        if output.status.code() == Some(1) {
            return Ok(DialogResult::Cancelled);
        }
        anyhow::bail!("zenity dialog failed");
    }
    let picked = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if picked.is_empty() {
        Ok(DialogResult::Cancelled)
    } else {
        Ok(DialogResult::Picked(picked))
    }
}

#[cfg(target_os = "windows")]
fn pick_windows(
    mode: DialogMode,
    prompt: Option<&str>,
    _default_dir: Option<&str>,
) -> Result<DialogResult> {
    let title = prompt
        .unwrap_or(default_prompt(mode))
        .replace(['\r', '\n'], " ")
        .replace('\'', "''");
    let script = match mode {
        DialogMode::Folder => format!(
            "Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.FolderBrowserDialog; $d.Description = '{title}'; if ($d.ShowDialog() -eq 'OK') {{ $d.SelectedPath }}"
        ),
        DialogMode::File | DialogMode::Workspace | DialogMode::App => {
            let filter = match mode {
                DialogMode::Workspace => {
                    "Workspace (*.code-workspace)|*.code-workspace|All Files (*.*)|*.*"
                }
                DialogMode::App => {
                    "Applications (*.exe;*.cmd;*.bat)|*.exe;*.cmd;*.bat|All Files (*.*)|*.*"
                }
                _ => "All Files (*.*)|*.*",
            };
            format!(
                "Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.OpenFileDialog; $d.Title = '{title}'; $d.Filter = '{filter}'; if ($d.ShowDialog() -eq 'OK') {{ $d.FileName }}"
            )
        }
    };
    let output = Command::new("powershell")
        .args(["-NoProfile", "-Command", &script])
        .output()
        .context("launch Windows native dialog")?;
    let picked = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if picked.is_empty() {
        Ok(DialogResult::Cancelled)
    } else {
        Ok(DialogResult::Picked(picked))
    }
}

fn default_prompt(mode: DialogMode) -> &'static str {
    match mode {
        DialogMode::File => "选择文件",
        DialogMode::Folder => "选择文件夹",
        DialogMode::Workspace => "选择工作空间 (.code-workspace)",
        DialogMode::App => "选择应用",
    }
}

#[cfg(target_os = "macos")]
fn escape_applescript(input: &str) -> String {
    input
        .replace(['\r', '\n'], " ")
        .replace('\\', "\\\\")
        .replace('"', "\\\"")
}

#[cfg(target_os = "macos")]
fn trim_trailing_slash(path: &str) -> String {
    if path == "/" {
        "/".to_string()
    } else {
        path.trim_end_matches('/').to_string()
    }
}
