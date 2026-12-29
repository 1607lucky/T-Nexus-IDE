use std::path::PathBuf;
use std::sync::Arc;

use anyhow::{Context, Result};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::mpsc;
use tracing::{error, info, warn};

use tnexus_protocol::RpcRequest;

use crate::handlers::{dispatch, AppState};
use crate::rpc::send_err;

pub type Outbox = mpsc::UnboundedSender<String>;

pub async fn serve(state: Arc<AppState>) -> Result<()> {
    if std::env::var("TNEXUS_RPC_TCP").ok().as_deref() == Some("1") {
        serve_tcp(state).await
    } else {
        serve_stdio(state).await
    }
}

async fn serve_stdio(state: Arc<AppState>) -> Result<()> {
    let (tx, rx) = mpsc::unbounded_channel::<String>();
    let writer = tokio::spawn(write_stdout(rx));
    read_lines(
        BufReader::new(tokio::io::stdin()).lines(),
        tx.clone(),
        state,
    )
    .await?;
    drop(tx);
    let _ = writer.await;
    Ok(())
}

async fn serve_tcp(state: Arc<AppState>) -> Result<()> {
    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .context("bind localhost RPC port")?;
    let port = listener.local_addr()?.port();
    write_port_file(port)?;
    info!("Daemon TCP RPC listening on 127.0.0.1:{port}");
    loop {
        tokio::select! {
            _ = shutdown_signal() => {
                info!("Daemon TCP RPC received shutdown signal");
                return Ok(());
            }
            accepted = listener.accept() => {
                let (stream, addr) = accepted.context("accept RPC client")?;
                spawn_tcp_client(stream, addr, Arc::clone(&state));
            }
        }
    }
}

fn spawn_tcp_client(stream: TcpStream, addr: std::net::SocketAddr, state: Arc<AppState>) {
    if !addr.ip().is_loopback() {
        warn!("Rejected non-loopback RPC client {addr}");
        return;
    }
    info!("RPC client connected from {addr}");
    tokio::spawn(async move {
        if let Err(err) = serve_stream(stream, state).await {
            warn!("RPC client session ended: {err:#}");
        }
    });
}

async fn shutdown_signal() {
    #[cfg(unix)]
    {
        use tokio::signal::unix::{signal, SignalKind};
        let mut sigterm = signal(SignalKind::terminate()).ok();
        tokio::select! {
            _ = tokio::signal::ctrl_c() => {}
            _ = async {
                if let Some(ref mut s) = sigterm {
                    s.recv().await;
                } else {
                    std::future::pending::<()>().await;
                }
            } => {}
        }
    }
    #[cfg(not(unix))]
    {
        let _ = tokio::signal::ctrl_c().await;
    }
}

async fn serve_stream(stream: TcpStream, state: Arc<AppState>) -> Result<()> {
    let (reader, mut writer) = stream.into_split();
    let (tx, mut rx) = mpsc::unbounded_channel::<String>();
    let write_task = tokio::spawn(async move {
        while let Some(line) = rx.recv().await {
            if writer.write_all(line.as_bytes()).await.is_err() {
                break;
            }
            if writer.write_all(b"\n").await.is_err() {
                break;
            }
            let _ = writer.flush().await;
        }
    });
    read_lines(BufReader::new(reader).lines(), tx.clone(), state).await?;
    drop(tx);
    let _ = write_task.await;
    Ok(())
}

async fn read_lines(
    mut lines: tokio::io::Lines<impl tokio::io::AsyncBufRead + Unpin>,
    tx: Outbox,
    state: Arc<AppState>,
) -> Result<()> {
    while let Some(line) = lines.next_line().await? {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        match serde_json::from_str::<RpcRequest>(trimmed) {
            Ok(req) => {
                let tx_clone = tx.clone();
                let state_clone = Arc::clone(&state);
                tokio::spawn(async move {
                    dispatch(req, tx_clone, state_clone).await;
                });
            }
            Err(err) => {
                warn!("Invalid JSON-RPC request: {err}");
                send_err(
                    &tx,
                    serde_json::Value::Null,
                    -32700,
                    format!("Parse error: {err}"),
                );
            }
        }
    }
    Ok(())
}

async fn write_stdout(mut rx: mpsc::UnboundedReceiver<String>) {
    let mut stdout = tokio::io::stdout();
    while let Some(line) = rx.recv().await {
        if stdout.write_all(line.as_bytes()).await.is_err() {
            error!("Failed to write to stdout");
            break;
        }
        if stdout.write_all(b"\n").await.is_err() {
            break;
        }
        let _ = stdout.flush().await;
    }
}

fn write_port_file(port: u16) -> Result<()> {
    let path = port_file_path();
    atomic_write(&path, &format!("{port}\n")).context("write daemon port file")
}

fn user_home() -> PathBuf {
    std::env::var("HOME")
        .or_else(|_| std::env::var("USERPROFILE"))
        .map(PathBuf::from)
        .unwrap_or_else(|_| PathBuf::from("."))
}

fn port_file_path() -> PathBuf {
    if let Ok(path) = std::env::var("TNEXUS_RPC_PORT_FILE") {
        if !path.trim().is_empty() {
            return PathBuf::from(path);
        }
    }
    user_home().join(".t-nexus").join("daemon.port")
}

pub fn persist_agent_done(session_id: &str, request_id: &str) {
    let path = user_home().join(".t-nexus").join("last-agent-done.json");
    let body = serde_json::json!({
        "session_id": session_id,
        "request_id": request_id,
        "at": unix_ms(),
    });
    if let Err(err) = atomic_write(&path, &format!("{body}\n")) {
        warn!("Failed to persist agent completion: {err}");
    }
}

fn atomic_write(path: &std::path::Path, content: &str) -> Result<()> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("state");
    let tmp = path.with_file_name(format!(".{name}.{}.tmp", std::process::id()));
    std::fs::write(&tmp, content)?;
    std::fs::rename(&tmp, path)?;
    Ok(())
}

fn unix_ms() -> u128 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0)
}
