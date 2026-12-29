mod cancel;
mod handlers;
mod rpc;
mod sequencer;
mod transport;
mod watchdog;

use std::sync::Arc;
use tracing::info;

use tnexus_agent::{
    AgentRunner, ApprovalRegistry, DiagnosticsRegistry, QuestionRegistry, SteerRegistry,
};
use tnexus_llm::LlmClient;

use crate::cancel::CancellationRegistry;
use crate::handlers::{AppState, DAEMON_NAME, DAEMON_VERSION};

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

    let llm = Arc::new(LlmClient::new());
    let approvals = Arc::new(ApprovalRegistry::new());
    let diagnostics = Arc::new(DiagnosticsRegistry::new());
    let steers = Arc::new(SteerRegistry::new());
    let questions = Arc::new(QuestionRegistry::new());
    let agent = Arc::new(AgentRunner::with_registries(
        Arc::clone(&llm),
        Arc::clone(&approvals),
        Arc::clone(&diagnostics),
        Arc::clone(&steers),
        Arc::clone(&questions),
    ));
    let hosts = agent.hosts();
    let state = Arc::new(AppState {
        agent,
        llm,
        cancellations: Arc::new(CancellationRegistry::new()),
        approvals,
        diagnostics,
        steers,
        questions,
        hosts,
        sequencer: sequencer::EventSequencer::new(),
    });

    let res = transport::serve(state).await;
    tnexus_agent::jobs::kill_all_jobs().await;
    info!("Shutting down {DAEMON_NAME}");
    res
}
