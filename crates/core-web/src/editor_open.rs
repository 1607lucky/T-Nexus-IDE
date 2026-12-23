//! Cross-platform external editor launcher supporting IDEA, VS Code,
//! OpenIDEA, local folder open, and user-added custom apps with install checks.

use std::path::Path;
use std::process::Command;

use anyhow::{bail, Context, Result};

use crate::paths::reject_dotdot;

pub fn open_in_external_editor(path: &str, line: Option<u64>) -> Result<()> {
    open_with_editor(None, path, line)
}

pub fn open_with_editor(editor: Option<&str>, path: &str, line: Option<u64>) -> Result<()> {
    reject_dotdot(path)?;
    let target_editor = editor
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("open");
    launch_editor(target_editor, path, line)
}

fn launch_editor(editor: &str, path: &str, line: Option<u64>) -> Result<()> {
    if editor == "open" {
        return open_locally(path);
    }
    if let Some(bin) = resolve_cli_bin(editor) {
        if try_spawn_cli(editor, &bin, path, line) {
            return Ok(());
        }
    }
    #[cfg(target_os = "macos")]
    {
        let candidates = macos_app_candidates(editor);
        for app in &candidates {
            if is_macos_app_installed(app) {
                Command::new("open")
                    .args(["-a", app, path])
                    .spawn()
                    .with_context(|| format!("打开应用「{app}」失败"))?;
                return Ok(());
            }
        }
    }
    bail!("{}", not_installed_message(editor))
}

fn not_installed_message(editor: &str) -> String {
    match editor {
        "idea" => "未检测到本地安装「IDEA」，请先安装 IntelliJ IDEA 或添加其他打开方式".into(),
        "code" => {
            "未检测到本地安装「VS Code」，请先安装 Visual Studio Code 或添加其他打开方式".into()
        }
        "openidea" => "未检测到本地安装「OpenIDEA」，请先安装 OpenIDEA 或添加其他打开方式".into(),
        other => format!("未找到应用或命令「{other}」，请检查本地是否已安装或命令路径是否正确"),
    }
}

fn resolve_cli_bin(cmd: &str) -> Option<std::path::PathBuf> {
    let trimmed = cmd.trim();
    if trimmed.is_empty() || trimmed.ends_with(".app") {
        return None;
    }
    let p = Path::new(trimmed);
    if p.is_absolute() || trimmed.contains('/') || trimmed.contains('\\') {
        return p.is_file().then(|| p.to_path_buf());
    }
    if let Some(paths) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&paths) {
            let candidate = dir.join(trimmed);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    #[cfg(unix)]
    {
        let mut fallback = vec![
            std::path::PathBuf::from("/opt/homebrew/bin"),
            std::path::PathBuf::from("/usr/local/bin"),
        ];
        if let Ok(home) = std::env::var("HOME") {
            fallback.push(std::path::PathBuf::from(home).join(".local/bin"));
        }
        for dir in fallback {
            let candidate = dir.join(trimmed);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    None
}

fn try_spawn_cli(editor: &str, bin: &Path, path: &str, line: Option<u64>) -> bool {
    let mut cmd = Command::new(bin);
    match editor {
        "code" => {
            let target = match line {
                Some(n) => format!("{path}:{n}"),
                None => path.to_string(),
            };
            cmd.arg("-g").arg(target);
        }
        "idea" | "openidea" => {
            if let Some(n) = line {
                cmd.arg("--line").arg(n.to_string());
            }
            cmd.arg(path);
        }
        _ => {
            cmd.arg(path);
        }
    }
    cmd.spawn().is_ok()
}

fn open_locally(path: &str) -> Result<()> {
    #[cfg(target_os = "macos")]
    let mut cmd = Command::new("open");
    #[cfg(target_os = "windows")]
    let mut cmd = Command::new("explorer");
    #[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
    let mut cmd = Command::new("xdg-open");

    cmd.arg(path)
        .spawn()
        .with_context(|| format!("打开本地目录失败: {path}"))?;
    Ok(())
}

#[cfg(target_os = "macos")]
fn macos_app_candidates(editor: &str) -> Vec<String> {
    match editor {
        "idea" => vec![
            "IntelliJ IDEA".into(),
            "IntelliJ IDEA CE".into(),
            "IntelliJ IDEA Ultimate".into(),
        ],
        "code" => vec!["Visual Studio Code".into()],
        "openidea" => vec!["OpenIDEA".into(), "OpenIdea".into()],
        other => vec![other.to_string()],
    }
}

#[cfg(target_os = "macos")]
fn is_macos_app_installed(app: &str) -> bool {
    use std::process::Stdio;
    if Path::new(app).exists() {
        return true;
    }
    Command::new("open")
        .args(["-Ra", app])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .is_ok_and(|s| s.success())
}
