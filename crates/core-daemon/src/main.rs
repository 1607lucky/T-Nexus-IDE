mod cancel;
mod handlers;
mod rpc;

use std::sync::Arc;
use tokio::io::{self, AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::sync::mpsc;
use tracing::{error, info, warn};

use tnexus_agent::{AgentRunner, ApprovalRegistry, DiagnosticsRegistry};
use tnexus_llm::LlmClient;
use tnexus_protocol::RpcRequest;

use crate::cancel::CancellationRegistry;
use crate::handlers::{dispatch, AppState, DAEMON_NAME, DAEMON_VERSION};
use crate::rpc::send_err;

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    // Log exclusively to stderr so stdout stays strictly clean for JSON-RPC frames.
    tracing_subscriber::fmt()
        .with_writer(std::io::stderr)
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env().unwrap_or_else(|_| {
                "tnexus_daemon=info,tnexus_index=info,tnexus_agent=info".into()
            }),
        )
        .init();

    info!("Starting {DAEMON_NAME} v{DAEMON_VERSION}");

    let (tx, mut rx) = mpsc::unbounded_channel::<String>();
    let llm = Arc::new(LlmClient::new());
    let approvals = Arc::new(ApprovalRegistry::new());
    let diagnostics = Arc::new(DiagnosticsRegistry::new());
    let state = Arc::new(AppState {
        agent: Arc::new(AgentRunner::with_registries(
            Arc::clone(&llm),
            Arc::clone(&approvals),
            Arc::clone(&diagnostics),
        )),
        llm,
        cancellations: Arc::new(CancellationRegistry::new()),
        approvals,
        diagnostics,
    });

    let writer_handle = tokio::spawn(async move {
        let mut stdout = io::stdout();
        while let Some(line) = rx.recv().await {
            if let Err(err) = stdout.write_all(line.as_bytes()).await {
                error!("Failed to write to stdout: {err}");
                break;
            }
            if let Err(err) = stdout.write_all(b"\n").await {
                error!("Failed to write newline to stdout: {err}");
                break;
            }
            let _ = stdout.flush().await;
        }
    });

    let mut lines = BufReader::new(io::stdin()).lines();
    while let Some(line) = lines.next_line().await? {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }

        let req: RpcRequest = match serde_json::from_str(trimmed) {
            Ok(r) => r,
            Err(err) => {
                warn!("Invalid JSON-RPC request: {err}");
                send_err(
                    &tx,
                    serde_json::Value::Null,
                    -32700,
                    format!("Parse error: {err}"),
                );
                continue;
            }
        };

        let tx_clone = tx.clone();
        let state_clone = Arc::clone(&state);
        tokio::spawn(async move {
            dispatch(req, tx_clone, state_clone).await;
        });
    }

    drop(tx);
    let _ = writer_handle.await;
    info!("Shutting down {DAEMON_NAME}");
    Ok(())
}
