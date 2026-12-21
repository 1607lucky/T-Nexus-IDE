use std::sync::Arc;

use tokio_util::sync::CancellationToken;

use tnexus_agent::AgentRunner;
use tnexus_llm::LlmClient;
use tnexus_protocol::{AgentEventKind, AgentRunParams, ChatMessage, ChatRole, LlmConfig};

#[tokio::test]
async fn pre_cancelled_token_emits_error_and_done() {
    let runner = AgentRunner::new(Arc::new(LlmClient::new()));
    let token = CancellationToken::new();
    token.cancel();
    let params = AgentRunParams {
        session_id: "s1".to_string(),
        request_id: "r1".to_string(),
        workspace_root: std::env::temp_dir().to_string_lossy().to_string(),
        workspace_roots: Vec::new(),
        messages: vec![ChatMessage {
            role: ChatRole::User,
            content: "hello".to_string(),
            tool_call_id: None,
            tool_calls: None,
            images: None,
            reasoning_content: None,
        }],
        config: LlmConfig {
            base_url: String::new(),
            api_key: String::new(),
            model: "mock".to_string(),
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
        max_steps: 4,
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
    };
    let mut events = Vec::new();
    runner
        .run_cancellable(params, token, |ev| events.push(ev))
        .await;
    assert_eq!(events.len(), 2);
    assert!(matches!(&events[0], AgentEventKind::Error { message } if message == "Cancelled"));
    assert!(matches!(&events[1], AgentEventKind::Done));
}
