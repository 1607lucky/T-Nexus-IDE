use std::path::PathBuf;
use std::sync::Arc;
use tnexus_agent::{mcp::status::probe_workspace_mcp, AgentRunner};
use tnexus_checkpoint::CheckpointManager;
use tnexus_protocol::{
    AcceptedRequestResult, AgentActiveRequestsResult, AgentEvent, AgentRunParams,
    CheckpointListParams, CheckpointOriginalParams, CheckpointOriginalResult,
    CheckpointRestoreParams, CheckpointRestoreResult, ContextReportParams, McpStatusParams,
    McpStatusResult, RpcRequest,
};

use crate::cancel::CancellationRegistry;
use crate::rpc::{send_err, send_notification, send_ok, Outbox};

pub fn handle_active_requests(req: RpcRequest, tx: Outbox, cancellations: &CancellationRegistry) {
    send_ok(
        &tx,
        req.id,
        &AgentActiveRequestsResult {
            request_ids: cancellations.active_ids(),
        },
    );
}

pub async fn handle_context_report(req: RpcRequest, tx: Outbox) {
    let params: ContextReportParams = match serde_json::from_value(req.params) {
        Ok(p) => p,
        Err(err) => {
            send_err(&tx, req.id, -32602, format!("Invalid params: {err}"));
            return;
        }
    };
    let root = PathBuf::from(params.workspace_root);
    match tokio::task::spawn_blocking(move || {
        tnexus_agent::context_report::build_context_report(&root, params.context_window_tokens)
    })
    .await
    {
        Ok(report) => send_ok(&tx, req.id, &report),
        Err(err) => send_err(&tx, req.id, -32000, format!("Context report failed: {err}")),
    }
}

pub async fn handle_mcp_status(req: RpcRequest, tx: Outbox) {
    let params: McpStatusParams = match serde_json::from_value(req.params) {
        Ok(p) => p,
        Err(err) => {
            send_err(&tx, req.id, -32602, format!("Invalid params: {err}"));
            return;
        }
    };
    let root = PathBuf::from(params.workspace_root);
    let servers = probe_workspace_mcp(&root).await;
    send_ok(&tx, req.id, &McpStatusResult { servers });
}

pub fn handle_checkpoint_list(req: RpcRequest, tx: Outbox) {
    let params: CheckpointListParams = match serde_json::from_value(req.params) {
        Ok(p) => p,
        Err(err) => {
            send_err(&tx, req.id, -32602, format!("Invalid params: {err}"));
            return;
        }
    };

    let root = PathBuf::from(params.workspace_root);
    match CheckpointManager::list(&root) {
        Ok(list) => send_ok(&tx, req.id, &list),
        Err(err) => send_err(
            &tx,
            req.id,
            -32000,
            format!("Checkpoint list failed: {err:#}"),
        ),
    }
}

pub fn handle_checkpoint_original(req: RpcRequest, tx: Outbox) {
    let params: CheckpointOriginalParams = match serde_json::from_value(req.params) {
        Ok(p) => p,
        Err(err) => {
            send_err(&tx, req.id, -32602, format!("Invalid params: {err}"));
            return;
        }
    };
    let root = PathBuf::from(params.workspace_root);
    match CheckpointManager::read_original(&root, &params.checkpoint_id, &params.file_path) {
        Ok((existed, content)) => {
            send_ok(&tx, req.id, &CheckpointOriginalResult { existed, content })
        }
        Err(err) => send_err(
            &tx,
            req.id,
            -32000,
            format!("Checkpoint read failed: {err:#}"),
        ),
    }
}

pub fn handle_checkpoint_restore(req: RpcRequest, tx: Outbox) {
    let params: CheckpointRestoreParams = match serde_json::from_value(req.params) {
        Ok(p) => p,
        Err(err) => {
            send_err(&tx, req.id, -32602, format!("Invalid params: {err}"));
            return;
        }
    };

    let root = PathBuf::from(params.workspace_root);
    match CheckpointManager::restore(&root, &params.checkpoint_id) {
        Ok(restored_files) => send_ok(
            &tx,
            req.id,
            &CheckpointRestoreResult {
                checkpoint_id: params.checkpoint_id,
                restored_files,
            },
        ),
        Err(err) => send_err(
            &tx,
            req.id,
            -32000,
            format!("Checkpoint restore failed: {err:#}"),
        ),
    }
}

pub async fn handle_run(
    req: RpcRequest,
    tx: Outbox,
    agent_runner: Arc<AgentRunner>,
    cancellations: Arc<CancellationRegistry>,
    sequencer: Arc<crate::sequencer::EventSequencer>,
) {
    let params: AgentRunParams = match serde_json::from_value(req.params) {
        Ok(p) => p,
        Err(err) => {
            send_err(&tx, req.id, -32602, format!("Invalid params: {err}"));
            return;
        }
    };

    let guard = cancellations.register(params.request_id.clone());

    send_ok(
        &tx,
        req.id,
        &AcceptedRequestResult {
            accepted: true,
            request_id: params.request_id.clone(),
        },
    );

    let session_id = params.session_id.clone();
    let request_id = params.request_id.clone();
    let tx_ev = tx.clone();

    let clock = crate::watchdog::new_activity_clock();
    let watchdog = crate::watchdog::Watchdog::start(guard.token(), std::sync::Arc::clone(&clock));

    agent_runner
        .run_cancellable(params, guard.token(), move |kind| {
            let waiting_user = matches!(
                kind,
                tnexus_protocol::AgentEventKind::CommandApprovalRequired { .. }
                    | tnexus_protocol::AgentEventKind::QuestionRequired { .. }
            );
            crate::watchdog::set_paused(&clock, waiting_user);
            crate::watchdog::touch(&clock);
            if matches!(kind, tnexus_protocol::AgentEventKind::Done) {
                crate::transport::persist_agent_done(&session_id, &request_id);
            }
            let seq = sequencer.next(&session_id);
            let payload = AgentEvent {
                session_id: session_id.clone(),
                request_id: request_id.clone(),
                seq,
                event: kind,
            };
            send_notification(&tx_ev, "agent/event", &payload);
        })
        .await;
    watchdog.finish();
}
