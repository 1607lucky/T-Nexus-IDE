use std::sync::Arc;
use tnexus_llm::LlmClient;
use tnexus_protocol::{
    ChatMessage, ChatRole, InlineCompletionParams, InlineCompletionResult, InlineEditParams,
    InlineEditResult, RpcRequest,
};

use crate::rpc::{send_err, send_ok, Outbox};

pub async fn handle_inline_edit(req: RpcRequest, tx: Outbox, llm_client: Arc<LlmClient>) {
    let params: InlineEditParams = match serde_json::from_value(req.params) {
        Ok(p) => p,
        Err(err) => {
            send_err(&tx, req.id, -32602, format!("Invalid params: {err}"));
            return;
        }
    };

    match run_inline_edit(params, llm_client).await {
        Ok(res) => send_ok(&tx, req.id, &res),
        Err(err) => send_err(&tx, req.id, -32000, format!("Inline edit failed: {err:#}")),
    }
}

pub async fn handle_inline_completion(req: RpcRequest, tx: Outbox, llm_client: Arc<LlmClient>) {
    let params: InlineCompletionParams = match serde_json::from_value(req.params) {
        Ok(p) => p,
        Err(err) => {
            send_err(&tx, req.id, -32602, format!("Invalid params: {err}"));
            return;
        }
    };

    match run_inline_completion(params, llm_client).await {
        Ok(res) => send_ok(&tx, req.id, &res),
        Err(err) => send_err(
            &tx,
            req.id,
            -32000,
            format!("Inline completion failed: {err:#}"),
        ),
    }
}

async fn run_inline_edit(
    params: InlineEditParams,
    llm_client: Arc<LlmClient>,
) -> anyhow::Result<InlineEditResult> {
    if params.config.model == "mock" || params.config.base_url.trim().is_empty() {
        return Ok(InlineEditResult {
            replacement: format!(
                "// [T-Nexus IDE Cmd+K Mock: {}]\n{}",
                params.instruction, params.selection
            ),
        });
    }

    let messages = vec![
        ChatMessage {
            role: ChatRole::System,
            content: "You are an inline code editor for T-Nexus IDE. Output ONLY the exact replacement code for <SELECTION>. No markdown fences or explanations.".to_string(),
            tool_call_id: None,
            tool_calls: None,
            images: None,
        },
        ChatMessage {
            role: ChatRole::User,
            content: format!(
                "File: {} ({})\nInstruction: {}\n\n<PREFIX>\n{}\n</PREFIX>\n<SELECTION>\n{}\n</SELECTION>\n<SUFFIX>\n{}\n</SUFFIX>",
                params.file_path,
                params.language_id,
                params.instruction,
                params.prefix,
                params.selection,
                params.suffix
            ),
            tool_call_id: None,
            tool_calls: None,
            images: None,
        },
    ];

    let resp = llm_client
        .chat_with_tools(&params.config, &messages, &[])
        .await?;
    Ok(InlineEditResult {
        replacement: strip_code_fences(&resp.content),
    })
}

async fn run_inline_completion(
    params: InlineCompletionParams,
    llm_client: Arc<LlmClient>,
) -> anyhow::Result<InlineCompletionResult> {
    if params.config.model == "mock" || params.config.base_url.trim().is_empty() {
        return Ok(InlineCompletionResult {
            completion: String::new(),
        });
    }

    let messages = vec![
        ChatMessage {
            role: ChatRole::System,
            content: "You are a low-latency inline code completion engine (Fill-in-the-Middle). Return ONLY the missing code to insert at <CURSOR>. No markdown fences, no commentary.".to_string(),
            tool_call_id: None,
            tool_calls: None,
            images: None,
        },
        ChatMessage {
            role: ChatRole::User,
            content: format!(
                "File: {} ({})\n{}<CURSOR>{}",
                params.file_path, params.language_id, params.prefix, params.suffix
            ),
            tool_call_id: None,
            tool_calls: None,
            images: None,
        },
    ];

    let resp = llm_client
        .chat_with_tools(&params.config, &messages, &[])
        .await?;
    Ok(InlineCompletionResult {
        completion: strip_code_fences(&resp.content),
    })
}

fn strip_code_fences(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.starts_with("```") && trimmed.ends_with("```") {
        let mut lines = trimmed.lines();
        lines.next();
        let body: Vec<&str> = lines.collect();
        if !body.is_empty() {
            return body[..body.len() - 1].join("\n");
        }
    }
    trimmed.to_string()
}
