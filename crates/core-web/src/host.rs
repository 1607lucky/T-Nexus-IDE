use std::sync::Arc;

use anyhow::Result;
use serde_json::{json, Value};
use tokio::sync::{broadcast, Mutex};

use crate::active_requests::ActiveRequests;
use crate::context;
use crate::daemon::DaemonClient;
use crate::files;
use crate::host_sessions;
use crate::sessions;
use crate::settings::{add_allow_command, llm_config, load_settings, WebSettings};
use crate::workspace::WorkspaceState;
use tnexus_protocol::LlmConfig;

#[derive(Default, Clone)]
pub struct RuntimeOpts {
    pub max_mode: Option<bool>,
    pub reasoning_effort: Option<String>,
}

pub struct HostState {
    pub workspace: Mutex<WorkspaceState>,
    pub daemon: Mutex<Option<Arc<DaemonClient>>>,
    pub runtime: Mutex<RuntimeOpts>,
    pub events: broadcast::Sender<Value>,
    pub active: ActiveRequests,
}

impl HostState {
    pub fn new(workspace: WorkspaceState) -> Self {
        let (events, _) = broadcast::channel(16384);
        Self {
            workspace: Mutex::new(workspace),
            daemon: Mutex::new(None),
            runtime: Mutex::new(RuntimeOpts::default()),
            events,
            active: ActiveRequests::default(),
        }
    }

    pub async fn daemon(&self) -> Result<Arc<DaemonClient>> {
        let mut slot = self.daemon.lock().await;
        if let Some(client) = slot.as_ref() {
            return Ok(Arc::clone(client));
        }
        let client = DaemonClient::connect().await?;
        *slot = Some(Arc::clone(&client));
        Ok(client)
    }

    /// Drops the cached daemon client so the next `daemon()` call reconnects.
    pub async fn invalidate_daemon(&self) {
        let mut slot = self.daemon.lock().await;
        *slot = None;
    }
}

pub async fn handle_host_message(state: &HostState, msg: Value) -> Result<Vec<Value>> {
    let kind = msg.get("type").and_then(|v| v.as_str()).unwrap_or("");
    let payload = msg.get("payload").cloned().unwrap_or(Value::Null);
    match kind {
        "sessions/list" => Ok(vec![json!({
            "type": "sessions/listResult",
            "payload": { "sessions": sessions::list_summaries() }
        })]),
        "session/isActive" => {
            let request_id = payload
                .get("requestId")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let active = crate::reconcile::is_request_active(state, &request_id).await;
            Ok(vec![json!({
                "type": "session/isActiveResult",
                "payload": { "requestId": request_id, "active": active }
            })])
        }
        "sessions/save" => host_sessions::save_session(payload).await,
        "sessions/load" => Ok(host_sessions::load_session(
            &payload,
            &state.active.snapshot(),
        )),
        "sessions/delete" => host_sessions::delete_session(&payload).await,
        "sessions/rename" | "sessions/pin" => {
            host_sessions::mutate_session(kind, &payload, &state.active.snapshot()).await
        }
        "tabs/load" => Ok(vec![
            json!({ "type": "tabs/restored", "payload": sessions::load_tabs(&state.active.snapshot()) }),
        ]),
        "tabs/save" => host_sessions::save_tabs(payload).await,
        "config/getModels" => Ok(vec![crate::model_meta::get_models_message(&state.events)]),
        "config/setModel" => context::set_model(&payload),
        "config/setPermissionMode" => context::set_permission_mode(&payload),
        "config/setContextWindow" => context::set_context_window(&payload),
        "config/allowCommand" => {
            if let Some(cmd) = payload.get("command").and_then(|v| v.as_str()) {
                add_allow_command(cmd)?;
            }
            Ok(vec![])
        }
        "config/runtime" => update_runtime(state, &payload).await,
        "checkpoint/keep" => Ok(vec![]),
        "commands/list" => {
            let ws = context::resolve_payload_workspace(state, &payload).await;
            Ok(vec![crate::skills_cmd::slash_commands(&ws)])
        }
        "context/listFiles" => list_files(state, &payload).await,
        "index/build" => crate::host_index::index_build(state, &payload).await,
        "index/status" => crate::host_index::index_status(state, &payload).await,
        "context/report" => crate::host_index::context_report(state, &payload).await,
        "agent/run" => run_agent(state, payload).await,
        "chat/send" => send_chat(state, payload).await,
        "request/cancel" => {
            daemon_passthrough(state, "request/cancel", cancel_params(&payload)).await
        }
        "agent/approve" | "agent/steer" | "agent/answer" => {
            handle_agent_control(state, kind, &payload).await
        }
        "checkpoint/restore" => restore_checkpoint(state, &payload).await,
        "checkpoint/diff" => context::diff_checkpoint(state, &payload).await,
        "checkpoint/stats" => crate::checkpoint_stats::compute_stats(state, &payload).await,
        "editor/openFile" => open_editor_file(state, &payload).await,
        "editor/readImage" => crate::attachments::read_workspace_image(state, &payload).await,
        "editor/openExternal" => Ok(vec![json!({
            "type": "ui/openExternal",
            "payload": { "url": payload.get("url").or_else(|| payload.get("filePath")) }
        })]),
        "editor/applyCode" | "terminal/runCode" => Ok(vec![]),
        "settings/openTnexus" => Ok(vec![json!({ "type": "ui/openSettings", "payload": {} })]),
        "review/findIssues" => Ok(vec![json!({
            "type": "ui/resumePrompt",
            "payload": { "text": "请审查本次会话中修改过的所有文件，排查潜在 Bug、边界条件和遗漏的测试。" }
        })]),
        "chat/compact" => context::compact_chat(state, &payload).await,
        _ => Ok(vec![]),
    }
}

async fn update_runtime(state: &HostState, payload: &Value) -> Result<Vec<Value>> {
    let mut rt = state.runtime.lock().await;
    rt.max_mode = payload.get("maxMode").and_then(|v| v.as_bool());
    rt.reasoning_effort = payload
        .get("reasoning")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned);
    Ok(vec![])
}

async fn list_files(state: &HostState, payload: &Value) -> Result<Vec<Value>> {
    let query = payload
        .get("query")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let workspace = context::resolve_payload_workspace(state, payload).await;
    let files =
        tokio::task::spawn_blocking(move || context::collect_workspace_files(&workspace, &query))
            .await
            .unwrap_or_default();
    Ok(vec![json!({
        "type": "context/filesResult",
        "payload": { "files": files }
    })])
}

async fn run_agent(state: &HostState, payload: Value) -> Result<Vec<Value>> {
    let request_id = payload
        .get("requestId")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let target_path = payload
        .get("targetPath")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let settings = load_settings();
    let rt = state.runtime.lock().await.clone();
    let mut cfg = llm_config(&settings);
    cfg.max_mode = rt.max_mode;
    cfg.reasoning_effort = rt.reasoning_effort;

    let Some(target) = target_path else {
        let root = crate::paths::tnexus_home().join("unbound");
        std::fs::create_dir_all(&root)?;
        let root_str = root.display().to_string();
        let raw_msgs = context::inject_attachments(
            &WorkspaceState::default(),
            payload.get("messages").cloned().unwrap_or(json!([])),
            payload.get("attachments"),
        );
        let messages = context::prepare_unbound_messages(raw_msgs);
        let params = agent_params(
            &payload,
            &cfg,
            &root_str,
            vec![root_str.clone()],
            messages,
            &settings,
        );
        return daemon_passthrough_active(state, "agent/run", params, &request_id).await;
    };

    let workspace = crate::workspace::open_workspace(std::path::Path::new(target))?;
    let Some(root) = workspace.primary.clone() else {
        return Ok(vec![chat_error(
            "未绑定有效项目或工作空间，已拒绝访问本地路径",
        )]);
    };
    let messages = context::inject_attachments(
        &workspace,
        payload.get("messages").cloned().unwrap_or(json!([])),
        payload.get("attachments"),
    );
    let params = agent_params(&payload, &cfg, &root, workspace.roots, messages, &settings);
    daemon_passthrough_active(state, "agent/run", params, &request_id).await
}

fn agent_params(
    payload: &Value,
    cfg: &LlmConfig,
    root: &str,
    roots: Vec<String>,
    messages: Value,
    settings: &WebSettings,
) -> Value {
    let permission_mode = payload
        .get("permissionMode")
        .and_then(|v| v.as_str())
        .filter(|m| matches!(*m, "ask" | "auto" | "always"))
        .unwrap_or(&settings.permission_mode);
    json!({
        "session_id": payload.get("sessionId").and_then(|v| v.as_str()).unwrap_or(""),
        "request_id": payload.get("requestId").and_then(|v| v.as_str()).unwrap_or(""),
        "workspace_root": root,
        "workspace_roots": roots,
        "messages": messages,
        "config": {
            "base_url": cfg.base_url,
            "api_key": cfg.api_key,
            "model": cfg.model,
            "proxy_url": cfg.proxy_url,
            "extra_headers": cfg.extra_headers,
            "fallback_model": cfg.fallback_model,
            "embedding_model": cfg.embedding_model,
            "temperature": cfg.temperature,
            "max_tokens": cfg.max_tokens,
            "max_mode": cfg.max_mode,
            "reasoning_effort": cfg.reasoning_effort,
            "context_window_tokens": cfg.context_window_tokens
        },
        "plan_only": payload.get("planOnly").and_then(|v| v.as_bool()).unwrap_or(false),
        "debug_mode": payload.get("debugMode").and_then(|v| v.as_bool()).unwrap_or(false),
        "ask_only": payload.get("askOnly").and_then(|v| v.as_bool()).unwrap_or(false),
        "manual_mode": payload.get("manualMode").and_then(|v| v.as_bool()).unwrap_or(false),
        "auto_run": payload.get("autoRun").and_then(|v| v.as_bool()).unwrap_or(false),
        "permission_mode": permission_mode,
        "allow_commands": settings.allow_commands,
        "deny_commands": settings.deny_commands,
        "custom_prompt": payload.get("customPrompt"),
        "pinned_skill": payload.get("pinnedSkill"),
        "privacy_mode": !settings.allow_network,
        "context_window_tokens": cfg.context_window_tokens,
    })
}

async fn send_chat(state: &HostState, payload: Value) -> Result<Vec<Value>> {
    let request_id = payload
        .get("requestId")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let target_path = payload
        .get("targetPath")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let root = target_path
        .and_then(|p| crate::workspace::open_workspace(std::path::Path::new(p)).ok())
        .and_then(|ws| ws.primary);
    let use_ctx = root.is_some()
        && payload
            .get("useCodebaseContext")
            .and_then(|v| v.as_bool())
            .unwrap_or(false);
    let settings = load_settings();
    let params = json!({
        "session_id": payload.get("sessionId").and_then(|v| v.as_str()).unwrap_or(""),
        "request_id": payload.get("requestId").and_then(|v| v.as_str()).unwrap_or(""),
        "messages": payload.get("messages").cloned().unwrap_or(json!([])),
        "config": llm_config(&settings),
        "workspace_root": root,
        "use_codebase_context": use_ctx
    });
    daemon_passthrough_active(state, "chat/send", params, &request_id).await
}

async fn restore_checkpoint(state: &HostState, payload: &Value) -> Result<Vec<Value>> {
    let workspace = context::resolve_payload_workspace(state, payload).await;
    let roots = context::candidate_roots(&workspace);
    if roots.is_empty() {
        return Ok(vec![]);
    }
    let cp_id = payload.get("checkpointId");
    let mut last_err = None;
    for root in roots {
        let params = json!({ "workspace_root": root, "checkpoint_id": cp_id });
        match daemon_passthrough(state, "checkpoint/restore", params).await {
            Ok(_) => {
                let ev =
                    json!({ "type": "checkpoint/restored", "payload": { "checkpointId": cp_id } });
                return Ok(vec![ev]);
            }
            Err(err) => last_err = Some(err),
        }
    }
    if let Some(err) = last_err {
        return Err(err);
    }
    Ok(vec![])
}

async fn open_editor_file(state: &HostState, payload: &Value) -> Result<Vec<Value>> {
    let path = payload
        .get("filePath")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let workspace = context::resolve_payload_workspace(state, payload).await;
    let abs = files::resolve_in_workspace(&workspace, path)?;
    let line = payload.get("startLine").and_then(|v| v.as_u64());
    let _ = crate::editor_open::open_in_external_editor(&abs.display().to_string(), line);
    Ok(vec![])
}

async fn handle_agent_control(
    state: &HostState,
    kind: &str,
    payload: &Value,
) -> Result<Vec<Value>> {
    let params = match kind {
        "agent/approve" => json!({
            "approval_id": payload.get("approvalId"),
            "approved": payload.get("approved").and_then(|v| v.as_bool()).unwrap_or(false),
            "reason": payload.get("reason"),
            "managed_retry": payload.get("managedRetry").and_then(|v| v.as_bool())
        }),
        "agent/steer" => json!({
            "request_id": payload.get("requestId"),
            "message": payload.get("message")
        }),
        _ => json!({
            "question_id": payload.get("questionId"),
            "answer": payload.get("answer").and_then(|v| v.as_str()).unwrap_or("")
        }),
    };
    daemon_passthrough(state, kind, params).await
}

async fn daemon_passthrough_active(
    state: &HostState,
    method: &str,
    params: Value,
    request_id: &str,
) -> Result<Vec<Value>> {
    if !request_id.is_empty() {
        state.active.mark_active(request_id);
    }
    match daemon_passthrough(state, method, params).await {
        Ok(replies) => Ok(replies),
        Err(err) => {
            state.active.mark_done(request_id);
            Err(err)
        }
    }
}

async fn daemon_passthrough(state: &HostState, method: &str, params: Value) -> Result<Vec<Value>> {
    let daemon = state.daemon().await?;
    daemon.request(method, params).await?;
    Ok(vec![])
}

fn cancel_params(payload: &Value) -> Value {
    json!({ "request_id": payload.get("requestId") })
}

fn chat_error(message: &str) -> Value {
    json!({
        "type": "agent/event",
        "payload": { "event": { "kind": "error", "message": message } }
    })
}
