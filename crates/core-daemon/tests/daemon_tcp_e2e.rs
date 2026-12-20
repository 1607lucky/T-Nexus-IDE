use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::net::TcpStream;
use std::process::{Command, Stdio};
use std::thread;
use std::time::Duration;

use serde_json::json;

#[test]
fn daemon_tcp_health_roundtrip() {
    let bin = env!("CARGO_BIN_EXE_tnexus-daemon");
    let pid = std::process::id();
    let port_file = std::env::temp_dir().join(format!("tnexus-daemon-tcp-{pid}.port"));
    let _ = fs::remove_file(&port_file);

    let mut child = Command::new(bin)
        .env("TNEXUS_RPC_TCP", "1")
        .env("TNEXUS_RPC_PORT_FILE", &port_file)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .expect("spawn tcp daemon");

    let port = wait_port(&port_file);
    let mut stream = TcpStream::connect(("127.0.0.1", port)).expect("connect tcp daemon");
    let req = json!({ "jsonrpc": "2.0", "id": 1, "method": "system/health", "params": {} });
    writeln!(stream, "{req}").expect("write health");
    stream.flush().expect("flush");
    let mut reader = BufReader::new(stream);
    let mut line = String::new();
    reader.read_line(&mut line).expect("read health");
    let value: serde_json::Value = serde_json::from_str(&line).expect("json-rpc frame");
    assert_eq!(value["result"]["status"], "ok");

    let _ = child.kill();
    let _ = child.wait();
    let _ = fs::remove_file(&port_file);
}

fn wait_port(path: &std::path::Path) -> u16 {
    for _ in 0..50 {
        if let Ok(raw) = fs::read_to_string(path) {
            if let Ok(port) = raw.trim().parse::<u16>() {
                return port;
            }
        }
        thread::sleep(Duration::from_millis(50));
    }
    panic!("daemon did not write TCP port file");
}
