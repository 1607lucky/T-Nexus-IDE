use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::process::{Command, Stdio};

use serde_json::{json, Value};

#[test]
fn daemon_ndjson_rpc_blackbox_lifecycle_and_stdout_discipline() {
    let bin = env!("CARGO_BIN_EXE_tnexus-daemon");
    let pid = std::process::id();
    let data_dir = std::env::temp_dir().join(format!("tnexus-daemon-e2e-data-{pid}"));
    let ws = std::env::temp_dir().join(format!("tnexus-daemon-e2e-ws-{pid}"));
    let _ = fs::remove_dir_all(&data_dir);
    let _ = fs::remove_dir_all(&ws);
    fs::create_dir_all(&ws).expect("mkdir ws");
    fs::write(
        ws.join("auth.rs"),
        "pub fn verify_session_token(token: &str) -> bool { !token.is_empty() }\n",
    )
    .expect("write auth.rs");

    let mut child = Command::new(bin)
        .env("TNEXUS_DATA_DIR", &data_dir)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("spawn tnexus-daemon");

    let mut stdin = child.stdin.take().expect("stdin");
    let mut reader = BufReader::new(child.stdout.take().expect("stdout"));

    let mut send_rpc = |id: u64, method: &str, params: Value| -> Value {
        let req = json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params });
        writeln!(stdin, "{req}").expect("write stdin");
        stdin.flush().expect("flush");
        let mut line = String::new();
        reader.read_line(&mut line).expect("read stdout");
        serde_json::from_str(&line).expect("every stdout frame MUST be valid JSON-RPC 2.0")
    };

    // 1. system/health
    let health = send_rpc(1, "system/health", json!({}));
    assert_eq!(health["result"]["status"], "ok");

    // 2. index/build (must NOT create .t-nexus inside workspace)
    let build = send_rpc(2, "index/build", json!({ "workspace_root": ws }));
    assert_eq!(build["result"]["total_files"], 1);
    assert!(
        !ws.join(".t-nexus").exists(),
        "index must live in ~/.t-nexus"
    );

    // 3. index/search
    let search = send_rpc(
        3,
        "index/search",
        json!({ "workspace_root": ws, "query": "verify_session_token", "top_k": 5 }),
    );
    let hits = search["result"]["hits"].as_array().expect("hits array");
    assert!(!hits.is_empty());
    assert_eq!(hits[0]["chunk"]["file_path"], "auth.rs");

    // 4. checkpoint/list & mcp/status
    let cps = send_rpc(4, "checkpoint/list", json!({ "workspace_root": ws }));
    assert!(cps["result"].is_array());
    let mcp = send_rpc(5, "mcp/status", json!({ "workspace_root": ws }));
    assert!(mcp["result"]["servers"].is_array());

    // 5. unknown method -> JSON-RPC -32601
    let err = send_rpc(6, "nonexistent/method", json!({}));
    assert_eq!(err["error"]["code"], -32601);

    // 6. request/cancel on unknown id -> cancelled: false
    let cancel = send_rpc(7, "request/cancel", json!({ "request_id": "missing-id" }));
    assert_eq!(cancel["result"]["cancelled"], false);

    drop(stdin);
    let status = child.wait().expect("wait daemon");
    assert!(status.success());

    let _ = fs::remove_dir_all(&ws);
    let _ = fs::remove_dir_all(&data_dir);
}
