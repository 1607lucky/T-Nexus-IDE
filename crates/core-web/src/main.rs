use tracing::info;

use tnexus_web::serve;

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    tracing_subscriber::fmt()
        .with_writer(tnexus_web::log_buffer::make_writer)
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "tnexus_web=info".into()),
        )
        .init();
    info!("Starting T-Nexus web host");
    serve().await
}
