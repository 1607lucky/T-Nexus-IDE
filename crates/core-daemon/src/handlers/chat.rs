use std::path::PathBuf;
use std::sync::Arc;
use tokio_util::sync::CancellationToken;
use tracing::error;

use tnexus_index::CodebaseIndex;
use tnexus_llm::LlmClient;
use tnexus_protocol::{
    AcceptedRequestResult, ChatChunkEvent, ChatMessage, ChatRole, ChatSendParams, RpcRequest,
};

use crate::cancel::CancellationRegistry;
use crate::rpc::{send_err, send_notification, send_ok, Outbox};

pub async fn handle_send(
    req: RpcRequest,
    tx: Outbox,
    llm_client: Arc<LlmClient>,
    cancellations: Arc<CancellationRegistry>,
) {
    let params: ChatSendParams = match serde_json::from_value(req.params) {
        Ok(p) => p,
        Err(err) => {
            send_err(&tx, req.id, -32602, format!("Invalid params: {err}"));
            return;
        }
    };

    let guard = cancellations.register(params.request_id.clone());

    send_ok(
        &tx,
        req.id,
        &AcceptedRequestResult {
            accepted: true,
            request_id: params.request_id.clone(),
        },
    );

    stream_chat_response(params, tx, llm_client, guard.token()).await;
}

async fn stream_chat_response(
    params: ChatSendParams,
    tx: Outbox,
    llm_client: Arc<LlmClient>,
    cancel: CancellationToken,
) {
    let user_query = params
        .messages
        .last()
        .map(|m| m.content.clone())
        .unwrap_or_default();

    let retrieved_hits = match retrieve_codebase_hits(&params, &user_query, &cancel).await {
        Some(hits) => hits,
        None => {
            emit_cancelled_chunk(&tx, &params);
            return;
        }
    };

    if params.config.model == "mock" || params.config.base_url.trim().is_empty() {
        stream_mock_reply(&params, &user_query, &retrieved_hits, &tx, &cancel).await;
        return;
    }

    let mut augmented = Vec::with_capacity(params.messages.len() + 2);
    if let Some(root) = params.workspace_root.as_deref() {
        let rules = tnexus_agent::rules::load_workspace_rules(std::path::Path::new(root));
        if !rules.trim().is_empty() {
            augmented.push(ChatMessage {
                role: ChatRole::System,
                content: rules,
                tool_call_id: None,
                tool_calls: None,
                images: None,
                reasoning_content: None,
            });
        }
    }
    if !retrieved_hits.is_empty() {
        augmented.push(ChatMessage {
            role: ChatRole::System,
            content: CodebaseIndex::format_context_prompt(&retrieved_hits),
            tool_call_id: None,
            tool_calls: None,
            images: None,
            reasoning_content: None,
        });
    }
    augmented.extend(params.messages.clone());

    let tx_delta = tx.clone();
    let session_id = params.session_id.clone();
    let request_id = params.request_id.clone();

    let result = llm_client
        .stream_chat_cancellable(&params.config, &augmented, cancel.clone(), move |delta| {
            emit_chunk(&tx_delta, &session_id, &request_id, delta, false, None);
        })
        .await;

    if cancel.is_cancelled() {
        emit_cancelled_chunk(&tx, &params);
        return;
    }

    match result {
        Ok(()) => emit_done(&tx, &params, None, format_sources(&retrieved_hits)),
        Err(err) => {
            error!("LLM streaming error: {err:#}");
            emit_chunk(
                &tx,
                &params.session_id,
                &params.request_id,
                String::new(),
                true,
                Some(err.to_string()),
            );
        }
    }
}

async fn retrieve_codebase_hits(
    params: &ChatSendParams,
    user_query: &str,
    cancel: &CancellationToken,
) -> Option<Vec<tnexus_protocol::SearchHit>> {
    if !params.use_codebase_context {
        return Some(Vec::new());
    }
    let Some(root_str) = &params.workspace_root else {
        return Some(Vec::new());
    };
    let root = PathBuf::from(root_str);
    let q = user_query.to_string();
    let handle = tokio::task::spawn_blocking(move || CodebaseIndex::search(&root, &q, 6));
    let res = tokio::select! {
        _ = cancel.cancelled() => return None,
        r = handle => r,
    };
    Some(res.ok().and_then(Result::ok).unwrap_or_default())
}

async fn stream_mock_reply(
    params: &ChatSendParams,
    user_query: &str,
    hits: &[tnexus_protocol::SearchHit],
    tx: &Outbox,
    cancel: &CancellationToken,
) {
    let context_summary = if hits.is_empty() {
        String::from("No codebase snippets attached.")
    } else {
        let refs: Vec<String> = hits
            .iter()
            .map(|h| {
                format!(
                    "{} (L{}-L{})",
                    h.chunk.file_path, h.chunk.start_line, h.chunk.end_line
                )
            })
            .collect();
        format!(
            "Retrieved {} local snippets: {}",
            refs.len(),
            refs.join(", ")
        )
    };

    let reply = format!(
        "[T-Nexus IDE Rust Core Connected]\nPrompt: \"{}\"\n@Codebase: {}\n\nConfigure `tnexus.llm.*` in Settings to enable real LLM streaming.",
        user_query, context_summary
    );

    for chunk in reply.as_bytes().chunks(12) {
        if cancel.is_cancelled() {
            emit_cancelled_chunk(tx, params);
            return;
        }
        let text = String::from_utf8_lossy(chunk).to_string();
        emit_chunk(
            tx,
            &params.session_id,
            &params.request_id,
            text,
            false,
            None,
        );
        tokio::select! {
            _ = cancel.cancelled() => {
                emit_cancelled_chunk(tx, params);
                return;
            }
            _ = tokio::time::sleep(std::time::Duration::from_millis(20)) => {}
        }
    }
    emit_done(tx, params, None, format_sources(hits));
}

fn format_sources(hits: &[tnexus_protocol::SearchHit]) -> Option<Vec<String>> {
    if hits.is_empty() {
        return None;
    }
    Some(
        hits.iter()
            .map(|h| {
                format!(
                    "{}:{}-{}",
                    h.chunk.file_path, h.chunk.start_line, h.chunk.end_line
                )
            })
            .collect(),
    )
}

fn emit_cancelled_chunk(tx: &Outbox, params: &ChatSendParams) {
    emit_done(tx, params, Some("Cancelled".to_string()), None);
}

fn emit_done(
    tx: &Outbox,
    params: &ChatSendParams,
    error: Option<String>,
    sources: Option<Vec<String>>,
) {
    let event = ChatChunkEvent {
        session_id: params.session_id.clone(),
        request_id: params.request_id.clone(),
        delta: String::new(),
        done: true,
        error,
        sources,
    };
    send_notification(tx, "chat/chunk", &event);
}

fn emit_chunk(
    tx: &Outbox,
    session_id: &str,
    request_id: &str,
    delta: String,
    done: bool,
    error: Option<String>,
) {
    let event = ChatChunkEvent {
        session_id: session_id.to_string(),
        request_id: request_id.to_string(),
        delta,
        done,
        error,
        sources: None,
    };
    send_notification(tx, "chat/chunk", &event);
}
