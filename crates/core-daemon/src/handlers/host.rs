use tnexus_agent::HostRegistry;
use tnexus_protocol::{
    AgentBrowserResult, AgentBrowserResultParams, AgentCommandResult, AgentCommandResultParams,
    RpcRequest,
};

use crate::rpc::{send_err, send_ok, Outbox};

pub fn handle_command_result(req: RpcRequest, tx: Outbox, hosts: &HostRegistry) {
    let params: AgentCommandResultParams = match serde_json::from_value(req.params) {
        Ok(p) => p,
        Err(err) => {
            send_err(&tx, req.id, -32602, format!("Invalid params: {err}"));
            return;
        }
    };
    let output = format!("Exit code: {}\n{}", params.exit_code, params.output);
    let resolved = hosts.resolve(&params.command_id, output);
    send_ok(
        &tx,
        req.id,
        &AgentCommandResult {
            command_id: params.command_id,
            resolved,
        },
    );
}

pub fn handle_browser_result(req: RpcRequest, tx: Outbox, hosts: &HostRegistry) {
    let params: AgentBrowserResultParams = match serde_json::from_value(req.params) {
        Ok(p) => p,
        Err(err) => {
            send_err(&tx, req.id, -32602, format!("Invalid params: {err}"));
            return;
        }
    };
    let resolved = hosts.resolve(&params.action_id, params.output);
    send_ok(
        &tx,
        req.id,
        &AgentBrowserResult {
            action_id: params.action_id,
            resolved,
        },
    );
}

pub async fn handle_jobs_list(req: RpcRequest, tx: Outbox) {
    let jobs = tnexus_agent::jobs::list_jobs().await;
    send_ok(&tx, req.id, &serde_json::json!({ "jobs": jobs }));
}

pub async fn handle_jobs_kill(req: RpcRequest, tx: Outbox) {
    let id = req
        .params
        .get("job_id")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    match tnexus_agent::jobs::kill_job(id).await {
        Ok(jobs) => send_ok(&tx, req.id, &serde_json::json!({ "jobs": jobs })),
        Err(err) => send_err(&tx, req.id, -32000, format!("{err:#}")),
    }
}

pub async fn handle_jobs_stdin(req: RpcRequest, tx: Outbox) {
    match tnexus_agent::jobs::write_job_stdin(&req.params).await {
        Ok(message) => send_ok(
            &tx,
            req.id,
            &serde_json::json!({ "ok": true, "message": message }),
        ),
        Err(err) => send_err(&tx, req.id, -32000, format!("{err:#}")),
    }
}

pub async fn handle_jobs_clear(req: RpcRequest, tx: Outbox) {
    let jobs = tnexus_agent::jobs::clear_finished_jobs().await;
    send_ok(&tx, req.id, &serde_json::json!({ "jobs": jobs }));
}
