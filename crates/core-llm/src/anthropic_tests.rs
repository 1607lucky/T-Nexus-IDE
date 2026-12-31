use super::*;
use tnexus_protocol::{ToolCall, ToolCallFunction};

#[test]
fn converts_messages_and_tools_to_anthropic_format() {
    let msgs = vec![
        ChatMessage {
            role: ChatRole::System,
            content: "Be helpful.".to_string(),
            tool_call_id: None,
            tool_calls: None,
            images: None,
            reasoning_content: None,
        },
        ChatMessage {
            role: ChatRole::User,
            content: "Hi".to_string(),
            tool_call_id: None,
            tool_calls: None,
            images: Some(vec!["data:image/png;base64,QUFB".to_string()]),
            reasoning_content: None,
        },
    ];
    let tools = vec![json!({
        "type": "function",
        "function": { "name": "read_file", "description": "Read", "parameters": { "type": "object" } }
    })];
    let body = build_anthropic_payload("claude-sonnet-4-20250514", &msgs, Some(&tools), true);
    assert_eq!(body["system"][0]["text"], "Be helpful.");
    assert_eq!(body["system"][0]["cache_control"]["type"], "ephemeral");
    assert_eq!(body["tools"][0]["name"], "read_file");
    assert_eq!(body["tools"][0]["cache_control"]["type"], "ephemeral");
    assert!(body["tools"][0].get("input_schema").is_some());
    assert_eq!(body["messages"][0]["content"][0]["type"], "image");
    assert_eq!(
        body["messages"][0]["content"][0]["source"]["media_type"],
        "image/png"
    );
    assert_eq!(
        body["messages"][0]["content"][1]["cache_control"]["type"],
        "ephemeral"
    );
}

#[test]
fn merges_consecutive_tool_results_and_user_steer_into_single_user_turn() {
    let msgs = vec![
        ChatMessage {
            role: ChatRole::Tool,
            content: "out1".to_string(),
            tool_call_id: Some("t1".into()),
            tool_calls: None,
            images: None,
            reasoning_content: None,
        },
        ChatMessage {
            role: ChatRole::Tool,
            content: "out2".to_string(),
            tool_call_id: Some("t2".into()),
            tool_calls: None,
            images: None,
            reasoning_content: None,
        },
        ChatMessage {
            role: ChatRole::User,
            content: "steer".to_string(),
            tool_call_id: None,
            tool_calls: None,
            images: None,
            reasoning_content: None,
        },
    ];
    let body = build_anthropic_payload("claude-sonnet-4-20250514", &msgs, None, true);
    let list = body["messages"].as_array().expect("messages array");
    assert_eq!(list.len(), 1);
    assert_eq!(list[0]["role"], "user");
    let blocks = list[0]["content"].as_array().expect("content blocks");
    assert_eq!(blocks.len(), 3);
    assert_eq!(blocks[0]["type"], "tool_result");
    assert_eq!(blocks[1]["type"], "tool_result");
    assert_eq!(blocks[2]["type"], "text");
}

#[test]
fn roundtrips_thinking_signature_and_guards_missing_signatures() {
    let msgs = vec![
        ChatMessage {
            role: ChatRole::User,
            content: "check".into(),
            tool_call_id: None,
            tool_calls: None,
            images: None,
            reasoning_content: None,
        },
        ChatMessage {
            role: ChatRole::Assistant,
            content: String::new(),
            tool_call_id: None,
            tool_calls: Some(vec![ToolCall {
                id: "toolu_1".into(),
                call_type: "function".into(),
                function: ToolCallFunction {
                    name: "read_file".into(),
                    arguments: r#"{"path":"a.rs"}"#.into(),
                },
            }]),
            images: None,
            reasoning_content: Some("inspect a.rs first".into()),
        },
        ChatMessage {
            role: ChatRole::Tool,
            content: "1: fn main() {}".into(),
            tool_call_id: Some("toolu_1".into()),
            tool_calls: None,
            images: None,
            reasoning_content: None,
        },
    ];

    let empty = HashMap::new();
    assert!(!can_enable_thinking(&msgs, &empty));

    let mut sigs = HashMap::new();
    sigs.insert("toolu_1".to_string(), "sig_abc123".to_string());
    assert!(can_enable_thinking(&msgs, &sigs));

    let body = build_anthropic_payload_with_sigs("claude-sonnet-4", &msgs, None, true, &sigs);
    let assistant_blocks = body["messages"][1]["content"].as_array().expect("blocks");
    assert_eq!(assistant_blocks[0]["type"], "thinking");
    assert_eq!(assistant_blocks[0]["thinking"], "inspect a.rs first");
    assert_eq!(assistant_blocks[0]["signature"], "sig_abc123");
    assert_eq!(assistant_blocks[1]["type"], "tool_use");
}

#[test]
fn merges_consecutive_assistant_messages_into_single_turn() {
    let msgs = vec![
        ChatMessage {
            role: ChatRole::User,
            content: "analyze".into(),
            tool_call_id: None,
            tool_calls: None,
            images: None,
            reasoning_content: None,
        },
        ChatMessage {
            role: ChatRole::Assistant,
            content: "Step 1 note.".into(),
            tool_call_id: None,
            tool_calls: None,
            images: None,
            reasoning_content: None,
        },
        ChatMessage {
            role: ChatRole::Assistant,
            content: String::new(),
            tool_call_id: None,
            tool_calls: Some(vec![ToolCall {
                id: "toolu_2".into(),
                call_type: "function".into(),
                function: ToolCallFunction {
                    name: "list_dir".into(),
                    arguments: r#"{"path":"."}"#.into(),
                },
            }]),
            images: None,
            reasoning_content: None,
        },
    ];
    let body = build_anthropic_payload("claude-sonnet-4-20250514", &msgs, None, true);
    let list = body["messages"].as_array().expect("messages array");
    assert_eq!(list.len(), 2);
    assert_eq!(list[1]["role"], "assistant");
    let blocks = list[1]["content"].as_array().expect("assistant blocks");
    assert_eq!(blocks.len(), 2);
    assert_eq!(blocks[0]["type"], "text");
    assert_eq!(blocks[1]["type"], "tool_use");
}

#[test]
fn prepends_user_message_when_history_starts_with_assistant() {
    let msgs = vec![ChatMessage {
        role: ChatRole::Assistant,
        content: "Compacted summary.".into(),
        tool_call_id: None,
        tool_calls: None,
        images: None,
        reasoning_content: None,
    }];
    let body = build_anthropic_payload("claude-sonnet-4-20250514", &msgs, None, true);
    let list = body["messages"].as_array().expect("messages array");
    assert_eq!(list.len(), 2);
    assert_eq!(list[0]["role"], "user");
    assert_eq!(list[1]["role"], "assistant");
}
