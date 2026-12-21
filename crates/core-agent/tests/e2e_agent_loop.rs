use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;

use serde_json::{json, Value};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use tokio_util::sync::CancellationToken;

use tnexus_agent::mcp::status::probe_workspace_mcp;
use tnexus_agent::{AgentRunner, ApprovalRegistry, DiagnosticsRegistry};
use tnexus_checkpoint::CheckpointManager;
use tnexus_llm::LlmClient;
use tnexus_protocol::{AgentEventKind, AgentRunParams, ChatMessage, ChatRole, LlmConfig};

type MockHandler = Arc<dyn Fn(usize, &Value) -> (u16, String) + Send + Sync>;

async fn spawn_mock_openai(handler: MockHandler) -> Option<String> {
    let listener = TcpListener::bind("127.0.0.1:0").await.ok()?;
    let addr = listener.local_addr().ok()?;
    let counter = Arc::new(AtomicUsize::new(0));
    tokio::spawn(async move {
        while let Ok((mut sock, _)) = listener.accept().await {
            let h = Arc::clone(&handler);
            let c = Arc::clone(&counter);
            tokio::spawn(async move {
                let req = read_http_request(&mut sock).await;
                if req.is_empty() {
                    return;
                }
                let body = req.split("\r\n\r\n").nth(1).unwrap_or("{}");
                let parsed: Value = serde_json::from_str(body).unwrap_or_else(|_| json!({}));
                let step = c.fetch_add(1, Ordering::SeqCst);
                let (status, payload) = h(step, &parsed);
                let streaming = parsed
                    .get("stream")
                    .and_then(Value::as_bool)
                    .unwrap_or(true);
                let ct = if status == 200 && streaming {
                    "text/event-stream"
                } else {
                    "application/json"
                };
                let resp = format!(
                    "HTTP/1.1 {status} OK\r\nContent-Type: {ct}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{payload}",
                    payload.len()
                );
                let _ = sock.write_all(resp.as_bytes()).await;
            });
        }
    });
    if tokio::net::TcpStream::connect(addr).await.is_err() {
        return None;
    }
    Some(format!("http://{addr}/v1"))
}

async fn read_http_request(sock: &mut tokio::net::TcpStream) -> String {
    let mut raw = Vec::new();
    let mut buf = [0u8; 8192];
    let mut expected_total: Option<usize> = None;
    loop {
        let n = sock.read(&mut buf).await.unwrap_or(0);
        if n == 0 {
            break;
        }
        raw.extend_from_slice(&buf[..n]);
        if expected_total.is_none() {
            if let Some(hdr_end) = raw.windows(4).position(|w| w == b"\r\n\r\n") {
                let hdrs = String::from_utf8_lossy(&raw[..hdr_end]);
                let cl = hdrs
                    .lines()
                    .find_map(|l| {
                        let (k, v) = l.split_once(':')?;
                        k.eq_ignore_ascii_case("content-length")
                            .then(|| v.trim().parse::<usize>().ok())
                            .flatten()
                    })
                    .unwrap_or(0);
                expected_total = Some(hdr_end + 4 + cl);
            }
        }
        if let Some(total) = expected_total {
            if raw.len() >= total {
                break;
            }
        }
    }
    String::from_utf8_lossy(&raw).to_string()
}

fn sse_tool_call(id: &str, name: &str, args: &str) -> String {
    let chunk = json!({
        "choices": [{
            "delta": {
                "tool_calls": [{
                    "index": 0,
                    "id": id,
                    "type": "function",
                    "function": { "name": name, "arguments": args }
                }]
            }
        }]
    });
    format!("data: {chunk}\n\ndata: [DONE]\n\n")
}

fn sse_two_tool_calls(first: (&str, &str, &str), second: (&str, &str, &str)) -> String {
    let chunk = json!({
        "choices": [{
            "delta": {
                "tool_calls": [
                    {
                        "index": 0,
                        "id": first.0,
                        "type": "function",
                        "function": { "name": first.1, "arguments": first.2 }
                    },
                    {
                        "index": 1,
                        "id": second.0,
                        "type": "function",
                        "function": { "name": second.1, "arguments": second.2 }
                    }
                ]
            }
        }]
    });
    format!("data: {chunk}\n\ndata: [DONE]\n\n")
}

fn sse_text(text: &str) -> String {
    let chunk = json!({ "choices": [{ "delta": { "content": text } }] });
    format!("data: {chunk}\n\ndata: [DONE]\n\n")
}

fn temp_workspace(tag: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("tnexus-e2e-{tag}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).expect("mkdir");
    dir
}

fn base_params(workspace: &Path, base_url: String, model: &str) -> AgentRunParams {
    AgentRunParams {
        session_id: "e2e-s1".to_string(),
        request_id: "e2e-r1".to_string(),
        workspace_root: workspace.to_string_lossy().to_string(),
        workspace_roots: Vec::new(),
        messages: vec![ChatMessage {
            role: ChatRole::User,
            content: "Update greeting".to_string(),
            tool_call_id: None,
            tool_calls: None,
            images: None,
            reasoning_content: None,
        }],
        config: LlmConfig {
            base_url,
            api_key: "test-key".to_string(),
            model: model.to_string(),
            proxy_url: None,
            extra_headers: None,
            fallback_model: None,
            embedding_model: None,
            temperature: None,
            max_tokens: None,
            max_mode: None,
            reasoning_effort: None,
            context_window_tokens: None,
        },
        max_steps: 6,
        plan_only: false,
        debug_mode: false,
        auto_run: true,
        ask_only: false,
        manual_mode: false,
        custom_prompt: None,
        pinned_skill: None,
        allow_commands: Vec::new(),
        deny_commands: Vec::new(),
        privacy_mode: false,
        permission_mode: None,
        context_window_tokens: None,
    }
}

#[tokio::test]
async fn e2e_agent_read_edit_checkpoint_and_rollback() {
    let data_dir = temp_workspace("data-edit");
    std::env::set_var("TNEXUS_DATA_DIR", &data_dir);
    let ws = temp_workspace("ws-edit");
    fs::write(ws.join("hello.txt"), "hello world\n").expect("write");

    let Some(base_url) = spawn_mock_openai(Arc::new(|step, _req| match step {
        0 => (
            200,
            sse_tool_call("c1", "read_file", r#"{"path":"hello.txt"}"#),
        ),
        1 => (
            200,
            sse_tool_call(
                "c2",
                "edit_file",
                r#"{"path":"hello.txt","search":"hello world","replace":"hello t-nexus"}"#,
            ),
        ),
        _ => (200, sse_text("Updated hello.txt cleanly.")),
    }))
    .await
    else {
        return;
    };

    let runner = AgentRunner::new(Arc::new(LlmClient::new()));
    let mut events = Vec::new();
    runner
        .run(base_params(&ws, base_url, "gpt-mock"), |ev| events.push(ev))
        .await;

    assert_eq!(
        fs::read_to_string(ws.join("hello.txt")).unwrap(),
        "hello t-nexus\n"
    );
    assert!(
        !ws.join(".t-nexus").exists(),
        "workspace repo must stay clean"
    );

    let cp_id = events
        .iter()
        .find_map(|ev| match ev {
            AgentEventKind::CheckpointCreated { checkpoint_id, .. } => Some(checkpoint_id.clone()),
            _ => None,
        })
        .expect("checkpoint should be created");

    CheckpointManager::restore(&ws, &cp_id).expect("restore");
    assert_eq!(
        fs::read_to_string(ws.join("hello.txt")).unwrap(),
        "hello world\n"
    );

    let _ = fs::remove_dir_all(&ws);
    let _ = fs::remove_dir_all(&data_dir);
}

#[tokio::test]
async fn e2e_plan_and_debug_modes_and_fallback_failover() {
    let ws = temp_workspace("ws-modes");
    let saw_debug = Arc::new(AtomicUsize::new(0));
    let saw_debug_clone = Arc::clone(&saw_debug);

    let Some(base_url) = spawn_mock_openai(Arc::new(move |_step, req| {
        let model = req.get("model").and_then(Value::as_str).unwrap_or("");
        let sys = req["messages"][0]["content"].as_str().unwrap_or("");
        if sys.contains("Diagnostic Debugger") {
            saw_debug_clone.fetch_add(1, Ordering::SeqCst);
        }
        if model == "primary-limited" {
            return (429, r#"{"error":{"message":"rate limited"}}"#.to_string());
        }
        (200, sse_text("Recovered via fallback model."))
    }))
    .await
    else {
        return;
    };

    let mut params = base_params(&ws, base_url, "primary-limited");
    params.debug_mode = true;
    params.config.fallback_model = Some("backup-ok".to_string());

    let runner = AgentRunner::new(Arc::new(LlmClient::new()));
    let mut text = String::new();
    runner
        .run(params, |ev| {
            if let AgentEventKind::TextDelta { delta } = ev {
                text.push_str(&delta);
            }
        })
        .await;

    assert!(
        saw_debug.load(Ordering::SeqCst) >= 1,
        "Debug prompt must be injected"
    );
    assert!(text.contains("Recovered via fallback model."));
    let _ = fs::remove_dir_all(&ws);
}

async fn spawn_approval_mock(requests: Arc<std::sync::Mutex<Vec<Value>>>) -> Option<String> {
    let requests_bg = Arc::clone(&requests);
    spawn_mock_openai(Arc::new(move |step, req| {
        if let Ok(mut list) = requests_bg.lock() {
            list.push(req.clone());
        }
        match step {
            0 => (
                200,
                sse_two_tool_calls(
                    (
                        "c1",
                        "run_command",
                        r#"{"command":"rm -rf /tmp/nonexistent-tnexus"}"#,
                    ),
                    ("c2", "run_command", r#"{"command":"echo should-not-run"}"#),
                ),
            ),
            _ => (200, sse_text("Acknowledged rejection.")),
        }
    }))
    .await
}

#[tokio::test]
async fn e2e_approval_gate_rejects_dangerous_command() {
    let ws = temp_workspace("ws-approval");
    let approvals = Arc::new(ApprovalRegistry::new());
    let approvals_bg = Arc::clone(&approvals);
    let requests = Arc::new(std::sync::Mutex::new(Vec::<Value>::new()));
    let Some(base_url) = spawn_approval_mock(Arc::clone(&requests)).await else {
        return;
    };

    let runner = AgentRunner::with_registries(
        Arc::new(LlmClient::new()),
        approvals,
        Arc::new(DiagnosticsRegistry::new()),
        Arc::new(tnexus_agent::SteerRegistry::new()),
        Arc::new(tnexus_agent::QuestionRegistry::new()),
    );
    let mut saw_approval = false;
    let mut tool_failed = false;
    let mut tool_calls = Vec::new();
    let mut text = String::new();

    runner
        .run_cancellable(
            base_params(&ws, base_url, "gpt-mock"),
            CancellationToken::new(),
            |ev| match ev {
                AgentEventKind::CommandApprovalRequired {
                    approval_id,
                    dangerous,
                    tool_call_id,
                    ..
                } => {
                    assert!(dangerous);
                    assert_eq!(tool_call_id.as_deref(), Some("c1"));
                    saw_approval = true;
                    approvals_bg.resolve(&approval_id, false);
                }
                AgentEventKind::ToolResult {
                    tool_name,
                    success,
                    output,
                    ..
                } if tool_name == "run_command" => {
                    tool_failed = !success;
                    assert!(output.contains("rejected"));
                }
                AgentEventKind::ToolCall { tool_call_id, .. } => tool_calls.push(tool_call_id),
                AgentEventKind::TextDelta { delta } => text.push_str(&delta),
                _ => {}
            },
        )
        .await;

    assert!(
        saw_approval,
        "Dangerous command must trigger approval even with auto_run=true"
    );
    assert!(tool_failed, "Rejected command must fail");
    assert_eq!(
        tool_calls,
        vec!["c1"],
        "remaining batch calls must be skipped"
    );
    assert!(
        text.contains("Acknowledged rejection."),
        "model gets one text-only turn after rejection"
    );
    let reqs = requests.lock().expect("requests lock");
    assert_eq!(reqs.len(), 2);
    assert!(reqs[1].get("tools").is_none());
    let _ = fs::remove_dir_all(&ws);
}

#[tokio::test]
async fn e2e_mcp_status_probe_reports_online_stdio_server() {
    let ws = temp_workspace("ws-mcp-probe");
    fs::create_dir_all(ws.join(".t-nexus")).expect("mkdir");
    let mock_js = r#"
const rl = require('readline').createInterface({ input: process.stdin });
rl.on('line', (line) => {
  if (!line.trim()) return;
  const req = JSON.parse(line);
  if (req.method === 'initialize') {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: req.id, result: { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'mock', version: '0.1.0' } } }) + '\n');
  } else if (req.method === 'tools/list') {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: req.id, result: { tools: [{ name: 'ping', description: 'Ping', inputSchema: { type: 'object' } }] } }) + '\n');
  }
});
"#;
    let cfg = json!({
        "mcpServers": {
            "live": { "command": "node", "args": ["-e", mock_js] },
            "off": { "command": "node", "args": ["-e", ""], "disabled": true }
        }
    });
    fs::write(ws.join(".t-nexus/mcp.json"), cfg.to_string()).expect("write");

    let statuses = probe_workspace_mcp(&ws).await;
    assert_eq!(statuses.len(), 2);
    let live = statuses.iter().find(|s| s.name == "live").expect("live");
    assert!(live.connected);
    assert_eq!(live.tool_count, 1);
    assert_eq!(live.tools, vec!["ping"]);
    let off = statuses.iter().find(|s| s.name == "off").expect("off");
    assert!(off.disabled && !off.connected);

    let _ = fs::remove_dir_all(&ws);
}

#[tokio::test]
async fn e2e_coordinator_runs_parallel_subagents() {
    let ws = temp_workspace("ws-coordinator");
    let Some(base_url) = spawn_mock_openai(Arc::new(|_step, req| {
        let sys = req["messages"][0]["content"].as_str().unwrap_or("");
        if sys.contains("Worker Subagent") {
            let task = req["messages"]
                .as_array()
                .and_then(|msgs| msgs.iter().find(|m| m["role"] == "user"))
                .and_then(|m| m["content"].as_str())
                .unwrap_or("");
            let content = if task.contains("Research A") {
                "A findings"
            } else {
                "B findings"
            };
            return (
                200,
                json!({ "choices": [{ "message": { "content": content } }] }).to_string(),
            );
        }
        let has_tool_result = req["messages"]
            .as_array()
            .is_some_and(|msgs| msgs.iter().any(|m| m["role"] == "tool"));
        if has_tool_result {
            return (200, sse_text("Coordinator summary"));
        }
        (
            200,
            sse_two_tool_calls(
                (
                    "s1",
                    "delegate_subagent",
                    r#"{"name":"worker-a","task":"Research A","kind":"explore"}"#,
                ),
                (
                    "s2",
                    "delegate_subagent",
                    r#"{"name":"worker-b","task":"Research B","kind":"explore"}"#,
                ),
            ),
        )
    }))
    .await
    else {
        return;
    };

    let params = base_params(&ws, base_url, "gpt-mock");
    let runner = AgentRunner::new(Arc::new(LlmClient::new()));
    let mut outputs = Vec::new();
    let mut names = Vec::new();
    let mut text = String::new();
    runner
        .run(params, |ev| match ev {
            AgentEventKind::ToolResult {
                tool_call_id,
                success,
                output,
                ..
            } => {
                assert!(success);
                outputs.push((tool_call_id, output));
            }
            AgentEventKind::SubagentStatus { name, .. } => names.push(name),
            AgentEventKind::TextDelta { delta } => text.push_str(&delta),
            _ => {}
        })
        .await;

    assert_eq!(outputs.len(), 2);
    assert!(outputs.iter().any(|(_, out)| out.contains("A findings")));
    assert!(outputs.iter().any(|(_, out)| out.contains("B findings")));
    assert!(names.iter().any(|n| n == "worker-a"));
    assert!(names.iter().any(|n| n == "worker-b"));
    assert!(text.contains("Coordinator summary"));
    let _ = fs::remove_dir_all(&ws);
}
