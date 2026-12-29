pub mod agent;
pub mod chat;
pub mod extra;
pub mod host;
pub mod index;
pub mod inline;

use std::sync::Arc;
use tnexus_agent::{
    AgentRunner, ApprovalRegistry, DiagnosticsRegistry, HostRegistry, QuestionRegistry,
    SteerRegistry,
};
use tnexus_llm::LlmClient;
use tnexus_protocol::{
    AgentApprovalParams, AgentApprovalResult, AgentDiagnosticsParams, AgentDiagnosticsResult,
    HealthStatus, RequestCancelParams, RequestCancelResult, RpcRequest,
};

use crate::cancel::CancellationRegistry;
use crate::rpc::{send_err, send_ok, Outbox};

pub const DAEMON_NAME: &str = "T-Nexus IDE Core Daemon";
pub const DAEMON_VERSION: &str = env!("CARGO_PKG_VERSION");

pub struct AppState {
    pub llm: Arc<LlmClient>,
    pub agent: Arc<AgentRunner>,
    pub cancellations: Arc<CancellationRegistry>,
    pub approvals: Arc<ApprovalRegistry>,
    pub diagnostics: Arc<DiagnosticsRegistry>,
    pub steers: Arc<SteerRegistry>,
    pub questions: Arc<QuestionRegistry>,
    pub hosts: Arc<HostRegistry>,
    pub sequencer: Arc<crate::sequencer::EventSequencer>,
}

pub async fn dispatch(req: RpcRequest, tx: Outbox, state: Arc<AppState>) {
    match req.method.as_str() {
        "system/health" => {
            let status = HealthStatus {
                name: DAEMON_NAME.to_string(),
                version: DAEMON_VERSION.to_string(),
                status: "ok".to_string(),
            };
            send_ok(&tx, req.id, &status);
        }
        "request/cancel" => handle_cancel(req, tx, &state.cancellations),
        "agent/activeRequests" => agent::handle_active_requests(req, tx, &state.cancellations),
        "agent/approve" => handle_approve(req, tx, &state.approvals),
        "agent/diagnostics" => handle_diagnostics(req, tx, &state.diagnostics),
        "agent/commandResult" => host::handle_command_result(req, tx, &state.hosts),
        "agent/browserResult" => host::handle_browser_result(req, tx, &state.hosts),
        "agent/steer" => extra::handle_steer(req, tx, &state.steers),
        "agent/answer" => extra::handle_answer(req, tx, &state.questions),
        "editor/syncBuffers" => extra::handle_buffers(req, tx),
        "chat/compact" => extra::handle_compact(req, tx, Arc::clone(&state.llm)).await,
        "llm/probe" => extra::handle_probe(req, tx, Arc::clone(&state.llm)).await,
        "memory/extract" => extra::handle_memory_extract(req, tx, Arc::clone(&state.llm)).await,
        "edit/apply" => extra::handle_apply(req, tx),
        "index/build" => index::handle_build(req, tx).await,
        "index/status" => index::handle_status(req, tx).await,
        "index/search" => index::handle_search(req, tx).await,
        "checkpoint/list" => agent::handle_checkpoint_list(req, tx),
        "checkpoint/restore" => agent::handle_checkpoint_restore(req, tx),
        "checkpoint/original" => agent::handle_checkpoint_original(req, tx),
        "mcp/status" => agent::handle_mcp_status(req, tx).await,
        "context/report" => agent::handle_context_report(req, tx).await,
        "jobs/list" => host::handle_jobs_list(req, tx).await,
        "jobs/kill" => host::handle_jobs_kill(req, tx).await,
        "jobs/stdin" => host::handle_jobs_stdin(req, tx).await,
        "jobs/clear" => host::handle_jobs_clear(req, tx).await,
        "agent/run" => {
            agent::handle_run(
                req,
                tx,
                Arc::clone(&state.agent),
                Arc::clone(&state.cancellations),
                Arc::clone(&state.sequencer),
            )
            .await;
        }
        "edit/inline" => {
            inline::handle_inline_edit(
                req,
                tx,
                Arc::clone(&state.llm),
                Arc::clone(&state.cancellations),
            )
            .await;
        }
        "completion/inline" => {
            inline::handle_inline_completion(req, tx, Arc::clone(&state.llm)).await;
        }
        "chat/send" => {
            chat::handle_send(
                req,
                tx,
                Arc::clone(&state.llm),
                Arc::clone(&state.cancellations),
            )
            .await;
        }
        other => send_err(&tx, req.id, -32601, format!("Method not found: {other}")),
    }
}

fn handle_cancel(req: RpcRequest, tx: Outbox, cancellations: &CancellationRegistry) {
    let params: RequestCancelParams = match serde_json::from_value(req.params) {
        Ok(p) => p,
        Err(err) => {
            send_err(&tx, req.id, -32602, format!("Invalid params: {err}"));
            return;
        }
    };

    let cancelled = cancellations.cancel(&params.request_id);
    send_ok(
        &tx,
        req.id,
        &RequestCancelResult {
            request_id: params.request_id,
            cancelled,
        },
    );
}

fn handle_approve(req: RpcRequest, tx: Outbox, approvals: &ApprovalRegistry) {
    let params: AgentApprovalParams = match serde_json::from_value(req.params) {
        Ok(p) => p,
        Err(err) => {
            send_err(&tx, req.id, -32602, format!("Invalid params: {err}"));
            return;
        }
    };

    let resolved = approvals.resolve_with_reason(
        &params.approval_id,
        params.approved,
        params.reason,
        params.managed_retry.unwrap_or(false),
    );
    send_ok(
        &tx,
        req.id,
        &AgentApprovalResult {
            approval_id: params.approval_id,
            resolved,
        },
    );
}

fn handle_diagnostics(req: RpcRequest, tx: Outbox, diagnostics: &DiagnosticsRegistry) {
    let params: AgentDiagnosticsParams = match serde_json::from_value(req.params) {
        Ok(p) => p,
        Err(err) => {
            send_err(&tx, req.id, -32602, format!("Invalid params: {err}"));
            return;
        }
    };

    let resolved = diagnostics.resolve(&params.diag_id, params.diagnostics);
    send_ok(
        &tx,
        req.id,
        &AgentDiagnosticsResult {
            diag_id: params.diag_id,
            resolved,
        },
    );
}
