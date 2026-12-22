use std::sync::Arc;

use tnexus_llm::LlmClient;
use tnexus_protocol::{
    ChatMessage, ChatRole, InlineCompletionParams, InlineCompletionResult, InlineEditChunkEvent,
    InlineEditParams, InlineEditResult, RpcRequest,
};
use tokio_util::sync::CancellationToken;

use crate::cancel::CancellationRegistry;
use crate::rpc::{send_err, send_notification, send_ok, Outbox};

pub async fn handle_inline_edit(
    req: RpcRequest,
    tx: Outbox,
    llm_client: Arc<LlmClient>,
    cancellations: Arc<CancellationRegistry>,
) {
    let params: InlineEditParams = match serde_json::from_value(req.params) {
        Ok(p) => p,
        Err(err) => {
            send_err(&tx, req.id, -32602, format!("Invalid params: {err}"));
            return;
        }
    };

    let request_id = params.request_id.clone().unwrap_or_default();
    let _cancel_guard =
        (!request_id.is_empty()).then(|| cancellations.register(request_id.clone()));
    let cancel = _cancel_guard
        .as_ref()
        .map(crate::cancel::CancelGuard::token)
        .unwrap_or_default();

    match run_inline_edit(params, llm_client, &tx, &request_id, cancel).await {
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
    tx: &Outbox,
    request_id: &str,
    cancel: CancellationToken,
) -> anyhow::Result<InlineEditResult> {
    if params.config.model == "mock" || params.config.base_url.trim().is_empty() {
        let replacement = format!(
            "// [T-Nexus IDE Cmd+K Mock: {}]\n{}",
            params.instruction, params.selection
        );
        emit_chunk(
            tx,
            request_id,
            &replacement,
            true,
            Some(replacement.clone()),
            None,
        );
        return Ok(InlineEditResult { replacement });
    }

    let messages = inline_edit_messages(&params);
    let mut acc = String::new();
    llm_client
        .stream_chat_cancellable(&params.config, &messages, cancel, |delta| {
            acc.push_str(&delta);
            emit_chunk(tx, request_id, &delta, false, None, None);
        })
        .await?;
    let replacement = strip_code_fences(&acc);
    emit_chunk(tx, request_id, "", true, Some(replacement.clone()), None);
    Ok(InlineEditResult { replacement })
}

fn inline_edit_messages(params: &InlineEditParams) -> Vec<ChatMessage> {
    vec![
        ChatMessage {
            role: ChatRole::System,
            content: "You are an inline code editor for T-Nexus IDE. Output ONLY the exact replacement code for <SELECTION>. No markdown fences or explanations.".to_string(),
            tool_call_id: None,
            tool_calls: None,
            images: None,
            reasoning_content: None,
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
            reasoning_content: None,
        },
    ]
}

async fn run_inline_completion(
    params: InlineCompletionParams,
    llm_client: Arc<LlmClient>,
) -> anyhow::Result<InlineCompletionResult> {
    if params.config.model == "mock" || params.config.base_url.trim().is_empty() {
        return Ok(InlineCompletionResult {
            completion: String::new(),
            replace_to_eol: false,
        });
    }

    let messages = vec![
        ChatMessage {
            role: ChatRole::System,
            content: "You are a low-latency inline code completion engine (Fill-in-the-Middle). Return ONLY the missing code to insert at <CURSOR>. No markdown fences, no commentary.".to_string(),
            tool_call_id: None,
            tool_calls: None,
            images: None,
            reasoning_content: None,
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
            reasoning_content: None,
        },
    ];

    let resp = llm_client
        .chat_with_tools(&params.config, &messages, &[])
        .await?;
    let completion = strip_code_fences(&resp.content);
    let rest = params.suffix.split('\n').next().unwrap_or("").trim();
    Ok(InlineCompletionResult {
        replace_to_eol: !rest.is_empty()
            && completion.lines().next().unwrap_or("").len() >= rest.len(),
        completion,
    })
}

fn emit_chunk(
    tx: &Outbox,
    request_id: &str,
    delta: &str,
    done: bool,
    replacement: Option<String>,
    error: Option<String>,
) {
    if request_id.is_empty() {
        return;
    }
    send_notification(
        tx,
        "edit/inline_chunk",
        &InlineEditChunkEvent {
            request_id: request_id.to_string(),
            delta: delta.to_string(),
            done,
            replacement,
            error,
        },
    );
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
