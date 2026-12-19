use std::path::PathBuf;
use std::sync::Arc;
use tracing::error;

use tnexus_index::CodebaseIndex;
use tnexus_llm::LlmClient;
use tnexus_protocol::{ChatChunkEvent, ChatMessage, ChatRole, ChatSendParams, RpcRequest};

use crate::rpc::{send_err, send_notification, send_ok, Outbox};

pub async fn handle_send(req: RpcRequest, tx: Outbox, llm_client: Arc<LlmClient>) {
    let params: ChatSendParams = match serde_json::from_value(req.params) {
        Ok(p) => p,
        Err(err) => {
            send_err(&tx, req.id, -32602, format!("Invalid params: {err}"));
            return;
        }
    };

    send_ok(
        &tx,
        req.id,
        &serde_json::json!({ "accepted": true, "request_id": params.request_id }),
    );

    stream_chat_response(params, tx, llm_client).await;
}

async fn stream_chat_response(params: ChatSendParams, tx: Outbox, llm_client: Arc<LlmClient>) {
    let user_query = params
        .messages
        .last()
        .map(|m| m.content.clone())
        .unwrap_or_default();

    let mut retrieved_hits = Vec::new();
    if params.use_codebase_context {
        if let Some(root_str) = &params.workspace_root {
            let root = PathBuf::from(root_str);
            let q = user_query.clone();
            if let Ok(Ok(hits)) =
                tokio::task::spawn_blocking(move || CodebaseIndex::search(&root, &q, 6)).await
            {
                retrieved_hits = hits;
            }
        }
    }

    if params.config.model == "mock" || params.config.base_url.trim().is_empty() {
        stream_mock_reply(&params, &user_query, &retrieved_hits, &tx).await;
        return;
    }

    let mut augmented = Vec::with_capacity(params.messages.len() + 1);
    if !retrieved_hits.is_empty() {
        augmented.push(ChatMessage {
            role: ChatRole::System,
            content: CodebaseIndex::format_context_prompt(&retrieved_hits),
            tool_call_id: None,
            tool_calls: None,
        });
    }
    augmented.extend(params.messages.clone());

    let tx_delta = tx.clone();
    let session_id = params.session_id.clone();
    let request_id = params.request_id.clone();

    let result = llm_client
        .stream_chat(&params.config, &augmented, move |delta| {
            emit_chunk(&tx_delta, &session_id, &request_id, delta, false, None);
        })
        .await;

    match result {
        Ok(()) => emit_chunk(
            &tx,
            &params.session_id,
            &params.request_id,
            String::new(),
            true,
            None,
        ),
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

async fn stream_mock_reply(
    params: &ChatSendParams,
    user_query: &str,
    hits: &[tnexus_protocol::SearchHit],
    tx: &Outbox,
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
        let text = String::from_utf8_lossy(chunk).to_string();
        emit_chunk(
            tx,
            &params.session_id,
            &params.request_id,
            text,
            false,
            None,
        );
        tokio::time::sleep(std::time::Duration::from_millis(20)).await;
    }
    emit_chunk(
        tx,
        &params.session_id,
        &params.request_id,
        String::new(),
        true,
        None,
    );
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
    };
    send_notification(tx, "chat/chunk", &event);
}
