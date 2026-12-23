use std::fs;
use std::path::Path;
use std::time::Duration;

use serde::Deserialize;
use tracing::warn;

use tnexus_pty::run_workspace_command_cancellable;
use tokio_util::sync::CancellationToken;

#[derive(Debug, Default, Deserialize)]
struct HooksFile {
    #[serde(default)]
    hooks: HooksMap,
}

#[derive(Debug, Default, Deserialize)]
struct HooksMap {
    #[serde(default)]
    session_start: Vec<HookSpec>,
    #[serde(default)]
    session_end: Vec<HookSpec>,
    #[serde(default)]
    pre_tool: Vec<HookSpec>,
    #[serde(default)]
    post_tool: Vec<HookSpec>,
    #[serde(default)]
    pre_shell: Vec<HookSpec>,
}

#[derive(Debug, Clone, Deserialize)]
struct HookSpec {
    #[serde(default)]
    command: String,
    #[serde(default)]
    timeout_secs: Option<u64>,
}

/// Runs matching command hooks. Hook failures are logged and never abort the Agent.
pub async fn run_hooks(
    workspace_root: &Path,
    event: &str,
    payload: &str,
    cancel: &CancellationToken,
) {
    if crate::sandbox::is_unbound_workspace(workspace_root) {
        return;
    }
    let Some(map) = load_hooks(workspace_root) else {
        return;
    };
    let specs = match event {
        "session_start" => map.session_start,
        "session_end" => map.session_end,
        "pre_tool" => map.pre_tool,
        "post_tool" => map.post_tool,
        "pre_shell" => map.pre_shell,
        _ => return,
    };
    for spec in specs {
        if spec.command.trim().is_empty() {
            continue;
        }
        let timeout = spec.timeout_secs.unwrap_or(15).clamp(1, 60);
        let cmd = format!(
            "TNEXUS_HOOK_EVENT={event} TNEXUS_HOOK_PAYLOAD={} {}",
            shell_escape(payload),
            spec.command
        );
        match tokio::time::timeout(
            Duration::from_secs(timeout + 1),
            run_workspace_command_cancellable(workspace_root, &cmd, timeout, cancel.clone()),
        )
        .await
        {
            Ok(Ok(_)) => {}
            Ok(Err(err)) => warn!("Hook `{event}` failed: {err:#}"),
            Err(_) => warn!("Hook `{event}` timed out"),
        }
    }
}

fn load_hooks(workspace_root: &Path) -> Option<HooksMap> {
    for rel in [".cursor/hooks.json", ".t-nexus/hooks.json"] {
        let path = workspace_root.join(rel);
        if let Ok(raw) = fs::read_to_string(path) {
            if let Ok(parsed) = serde_json::from_str::<HooksFile>(&raw) {
                return Some(parsed.hooks);
            }
        }
    }
    None
}

fn shell_escape(raw: &str) -> String {
    let clipped: String = raw.chars().take(400).collect();
    if cfg!(target_os = "windows") {
        format!("\"{}\"", clipped.replace('"', "\"\""))
    } else {
        format!("'{}'", clipped.replace('\'', "'\\''"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shell_escape_neutralizes_command_substitution() {
        let escaped = shell_escape("$(rm -rf /) `whoami` 'quoted'");
        #[cfg(not(target_os = "windows"))]
        assert_eq!(escaped, "'$(rm -rf /) `whoami` '\\''quoted'\\'''");
        assert!(!escaped.is_empty());
    }
}
