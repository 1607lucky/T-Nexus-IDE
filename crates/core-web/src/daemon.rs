use std::path::PathBuf;
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;

use anyhow::{bail, Context, Result};
use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::net::TcpStream;
use tokio::process::{Child, Command};
use tokio::sync::{broadcast, Mutex};
use tracing::{info, warn};

use crate::paths::tnexus_home;

pub struct DaemonClient {
    writer: Mutex<tokio::net::tcp::OwnedWriteHalf>,
    next_id: AtomicU64,
    pending: Mutex<std::collections::HashMap<u64, tokio::sync::oneshot::Sender<Value>>>,
    events: broadcast::Sender<Value>,
    closed_notify: tokio::sync::Notify,
    _child: Mutex<Option<Child>>,
}

impl DaemonClient {
    pub async fn connect() -> Result<Arc<Self>> {
        let port = ensure_daemon().await?;
        let stream = TcpStream::connect(("127.0.0.1", port))
            .await
            .with_context(|| format!("connect daemon 127.0.0.1:{port}"))?;
        let (reader, writer) = stream.into_split();
        let (events, _) = broadcast::channel(16384);
        let client = Arc::new(Self {
            writer: Mutex::new(writer),
            next_id: AtomicU64::new(1),
            pending: Mutex::new(std::collections::HashMap::new()),
            events,
            closed_notify: tokio::sync::Notify::new(),
            _child: Mutex::new(None),
        });
        let reader_client = Arc::clone(&client);
        tokio::spawn(async move {
            if let Err(err) = read_loop(reader, reader_client).await {
                warn!("daemon read loop ended: {err:#}");
            }
        });
        Ok(client)
    }

    pub fn subscribe(&self) -> broadcast::Receiver<Value> {
        self.events.subscribe()
    }

    /// Resolves once the reader loop has exited (daemon TCP connection lost).
    pub async fn closed(&self) {
        self.closed_notify.notified().await;
    }

    pub async fn request(&self, method: &str, params: Value) -> Result<Value> {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = tokio::sync::oneshot::channel();
        self.pending.lock().await.insert(id, tx);
        let frame = json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params });
        let mut writer = self.writer.lock().await;
        writer
            .write_all(format!("{frame}\n").as_bytes())
            .await
            .context("write daemon frame")?;
        writer.flush().await?;
        drop(writer);
        let reply = rx.await.context("daemon reply dropped")?;
        if let Some(err) = reply.get("error") {
            bail!("daemon error: {err}");
        }
        Ok(reply.get("result").cloned().unwrap_or(Value::Null))
    }
}

async fn read_loop(
    reader: tokio::net::tcp::OwnedReadHalf,
    client: Arc<DaemonClient>,
) -> Result<()> {
    let mut lines = BufReader::new(reader).lines();
    while let Some(line) = lines.next_line().await? {
        let value: Value = match serde_json::from_str(&line) {
            Ok(v) => v,
            Err(err) => {
                warn!("invalid daemon frame: {err}");
                continue;
            }
        };
        if let Some(id) = value.get("id").and_then(|v| v.as_u64()) {
            if let Some(tx) = client.pending.lock().await.remove(&id) {
                let _ = tx.send(value);
            }
            continue;
        }
        if value.get("method").is_some() {
            let _ = client.events.send(value);
        }
    }
    // Reader loop exited: the TCP connection to the daemon is gone. Wake any
    // task waiting in `closed()` so the host can reconcile dropped runs.
    client.closed_notify.notify_waiters();
    Ok(())
}

async fn ensure_daemon() -> Result<u16> {
    let port_file = tnexus_home().join("web-daemon.port");
    if let Some(port) = read_port(&port_file) {
        if TcpStream::connect(("127.0.0.1", port)).await.is_ok() {
            return Ok(port);
        }
    }
    spawn_daemon(&port_file).await
}

async fn spawn_daemon(port_file: &PathBuf) -> Result<u16> {
    let binary = find_daemon_binary()?;
    std::fs::create_dir_all(tnexus_home())?;
    let _ = std::fs::remove_file(port_file);
    info!("Starting daemon {}", binary.display());
    let child = Command::new(&binary)
        .env("TNEXUS_RPC_TCP", "1")
        .env("TNEXUS_RPC_PORT_FILE", port_file)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::inherit())
        .kill_on_drop(false)
        .spawn()
        .context("spawn tnexus-daemon")?;
    if let Some(pid) = child.id() {
        let _ = std::fs::write(tnexus_home().join("web-daemon.pid"), pid.to_string());
    }
    for _ in 0..40 {
        tokio::time::sleep(std::time::Duration::from_millis(100)).await;
        if let Some(port) = read_port(port_file) {
            return Ok(port);
        }
    }
    bail!("daemon did not write {}", port_file.display());
}

fn read_port(path: &PathBuf) -> Option<u16> {
    std::fs::read_to_string(path)
        .ok()
        .and_then(|raw| raw.trim().parse().ok())
}

fn find_daemon_binary() -> Result<PathBuf> {
    if let Ok(path) = std::env::var("TNEXUS_DAEMON_BIN") {
        let path = PathBuf::from(path);
        if path.is_file() {
            return Ok(path);
        }
    }
    let mut candidates = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join("tnexus-daemon"));
        }
    }
    if let Ok(target) = std::env::var("CARGO_TARGET_DIR") {
        candidates.push(PathBuf::from(&target).join("debug/tnexus-daemon"));
        candidates.push(PathBuf::from(&target).join("release/tnexus-daemon"));
    }
    candidates.push(PathBuf::from("target/debug/tnexus-daemon"));
    candidates.push(PathBuf::from("target/release/tnexus-daemon"));
    for path in candidates {
        if path.is_file() {
            return Ok(path);
        }
    }
    bail!("tnexus-daemon not found; run cargo build -p tnexus-daemon");
}
