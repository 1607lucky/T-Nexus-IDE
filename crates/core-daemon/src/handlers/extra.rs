use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use tnexus_agent::buffers::replace_buffers;
use tnexus_agent::{QuestionRegistry, SteerRegistry};
use tnexus_checkpoint::CheckpointManager;
use tnexus_edit::apply_snippet;
use tnexus_llm::LlmClient;
use tnexus_protocol::{
    AgentAnswerParams, AgentAnswerResult, AgentSteerParams, AgentSteerResult, ChatCompactParams,
    ChatCompactResult, ChatMessage, ChatRole, EditApplyParams, EditApplyResult, LlmProbeParams,
    LlmProbeResult, MemoryExtractParams, MemoryExtractResult, RpcRequest,
};

use crate::rpc::{send_err, send_ok, Outbox};

const COMPACT_MSG_MAX_CHARS: usize = 2_500;
const COMPACT_TOTAL_MAX_CHARS: usize = 48_000;
const AUX_LLM_TIMEOUT: Duration = Duration::from_secs(60);

pub fn handle_steer(req: RpcRequest, tx: Outbox, steers: &SteerRegistry) {
    let params: AgentSteerParams = match serde_json::from_value(req.params) {
        Ok(p) => p,
        Err(err) => {
            send_err(&tx, req.id, -32602, format!("Invalid params: {err}"));
            return;
        }
    };
    let accepted = steers.push(&params.request_id, params.message);
    send_ok(
        &tx,
        req.id,
        &AgentSteerResult {
            request_id: params.request_id,
            accepted,
        },
    );
}

pub fn handle_answer(req: RpcRequest, tx: Outbox, questions: &QuestionRegistry) {
    let params: AgentAnswerParams = match serde_json::from_value(req.params) {
        Ok(p) => p,
        Err(err) => {
            send_err(&tx, req.id, -32602, format!("Invalid params: {err}"));
            return;
        }
    };
    let resolved = questions.resolve(&params.question_id, params.answer);
    send_ok(
        &tx,
        req.id,
        &AgentAnswerResult {
            question_id: params.question_id,
            resolved,
        },
    );
}

pub fn handle_buffers(req: RpcRequest, tx: Outbox) {
    let files = req
        .params
        .get("files")
        .cloned()
        .and_then(|v| serde_json::from_value::<HashMap<String, String>>(v).ok())
        .unwrap_or_default();
    replace_buffers(files);
    send_ok(&tx, req.id, &serde_json::json!({ "ok": true }));
}

pub async fn handle_compact(req: RpcRequest, tx: Outbox, llm: Arc<LlmClient>) {
    let params: ChatCompactParams = match serde_json::from_value(req.params) {
        Ok(p) => p,
        Err(err) => {
            send_err(&tx, req.id, -32602, format!("Invalid params: {err}"));
            return;
        }
    };
    match compact_with_model(&llm, params).await {
        Ok(summary) => send_ok(&tx, req.id, &ChatCompactResult { summary }),
        Err(err) => send_err(&tx, req.id, -32000, format!("Compact failed: {err:#}")),
    }
}

async fn compact_with_model(llm: &LlmClient, params: ChatCompactParams) -> anyhow::Result<String> {
    if params.config.model == "mock" || params.config.base_url.trim().is_empty() {
        let bullets: Vec<String> = params
            .messages
            .iter()
            .take(12)
            .map(|m| format!("- {}", m.content.chars().take(120).collect::<String>()))
            .collect();
        return Ok(bullets.join("\n"));
    }
    let transcript = bounded_transcript(&params.messages, COMPACT_TOTAL_MAX_CHARS);
    let messages = vec![
        ChatMessage {
            role: ChatRole::System,
            content: "Summarize the conversation for later continuation. Keep decisions, file paths, and remaining tasks.".to_string(),
            tool_call_id: None,
            tool_calls: None,
            images: None,
            reasoning_content: None,
        },
        ChatMessage {
            role: ChatRole::User,
            content: transcript,
            tool_call_id: None,
            tool_calls: None,
            images: None,
            reasoning_content: None,
        },
    ];
    let resp = tokio::time::timeout(
        AUX_LLM_TIMEOUT,
        llm.chat_with_tools(&params.config, &messages, &[]),
    )
    .await
    .map_err(|_| anyhow::anyhow!("Compact request timed out after 60s"))??;
    Ok(resp.content)
}

fn bounded_transcript(messages: &[ChatMessage], total_limit: usize) -> String {
    let entries: Vec<String> = messages
        .iter()
        .map(|msg| {
            let mut body: String = msg.content.chars().take(COMPACT_MSG_MAX_CHARS).collect();
            if let Some(calls) = &msg.tool_calls {
                let names: Vec<&str> = calls.iter().map(|c| c.function.name.as_str()).collect();
                if !names.is_empty() {
                    body.push_str(&format!(" [tools: {}]", names.join(", ")));
                }
            }
            format!("{:?}: {}", msg.role, body)
        })
        .collect();
    let total_chars: usize = entries.iter().map(|e| e.chars().count() + 2).sum();
    if total_chars <= total_limit {
        return entries.join("\n\n");
    }

    let head_budget = total_limit / 4;
    let mut head_parts: Vec<&str> = Vec::new();
    let mut head_used = 0usize;
    let mut head_end = 0usize;
    for (idx, entry) in entries.iter().enumerate() {
        let len = entry.chars().count() + 2;
        if head_used + len > head_budget {
            break;
        }
        head_parts.push(entry.as_str());
        head_used += len;
        head_end = idx + 1;
    }

    let marker = "... [middle transcript omitted for compaction] ...";
    let tail_budget = total_limit
        .saturating_sub(head_used)
        .saturating_sub(marker.len() + 4);
    let mut tail_parts: Vec<&str> = Vec::new();
    let mut tail_used = 0usize;
    for entry in entries[head_end..].iter().rev() {
        let len = entry.chars().count() + 2;
        if tail_used + len > tail_budget {
            break;
        }
        tail_parts.push(entry.as_str());
        tail_used += len;
    }
    tail_parts.reverse();

    if tail_parts.is_empty() {
        return entries
            .join("\n\n")
            .chars()
            .take(total_limit)
            .collect::<String>();
    }
    let mut out = head_parts;
    out.push(marker);
    out.extend(tail_parts);
    out.join("\n\n")
}

pub async fn handle_memory_extract(req: RpcRequest, tx: Outbox, llm: Arc<LlmClient>) {
    let params: MemoryExtractParams = match serde_json::from_value(req.params) {
        Ok(p) => p,
        Err(err) => {
            send_err(&tx, req.id, -32602, format!("Invalid params: {err}"));
            return;
        }
    };
    match extract_memories(&llm, params).await {
        Ok(facts) => send_ok(&tx, req.id, &MemoryExtractResult { facts }),
        Err(err) => send_err(
            &tx,
            req.id,
            -32000,
            format!("Memory extract failed: {err:#}"),
        ),
    }
}

async fn extract_memories(
    llm: &LlmClient,
    params: MemoryExtractParams,
) -> anyhow::Result<Vec<String>> {
    if params.config.model == "mock" || params.config.base_url.trim().is_empty() {
        return Ok(extract_mock_facts(&params.messages));
    }
    let transcript = params
        .messages
        .iter()
        .map(|m| format!("{:?}: {}", m.role, m.content))
        .collect::<Vec<_>>()
        .join("\n\n");
    let messages = vec![
        ChatMessage {
            role: ChatRole::System,
            content: "Extract durable user facts: preferences, language, toolchain, project constraints, and recurring instructions. Return one fact per line, no numbering.".to_string(),
            tool_call_id: None,
            tool_calls: None,
            images: None,
            reasoning_content: None,
        },
        ChatMessage {
            role: ChatRole::User,
            content: transcript.chars().take(12_000).collect(),
            tool_call_id: None,
            tool_calls: None,
            images: None,
            reasoning_content: None,
        },
    ];
    let resp = tokio::time::timeout(
        AUX_LLM_TIMEOUT,
        llm.chat_with_tools(&params.config, &messages, &[]),
    )
    .await
    .map_err(|_| anyhow::anyhow!("Memory extraction timed out after 60s"))??;
    Ok(resp
        .content
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .take(12)
        .map(str::to_string)
        .collect())
}

pub async fn handle_probe(req: RpcRequest, tx: Outbox, llm: Arc<LlmClient>) {
    let params: LlmProbeParams = match serde_json::from_value(req.params) {
        Ok(p) => p,
        Err(err) => {
            send_err(&tx, req.id, -32602, format!("Invalid params: {err}"));
            return;
        }
    };
    if params.config.model == "mock" || params.config.base_url.trim().is_empty() {
        send_ok(
            &tx,
            req.id,
            &LlmProbeResult {
                ok: true,
                message: "Mock mode is active. Configure a real provider to probe.".to_string(),
            },
        );
        return;
    }
    let messages = vec![ChatMessage {
        role: ChatRole::User,
        content: "Reply with the single word pong.".to_string(),
        tool_call_id: None,
        tool_calls: None,
        images: None,
        reasoning_content: None,
    }];
    match llm.chat_with_tools(&params.config, &messages, &[]).await {
        Ok(resp) => send_ok(
            &tx,
            req.id,
            &LlmProbeResult {
                ok: true,
                message: format!("Connected. Model replied: {}", resp.content.trim()),
            },
        ),
        Err(err) => send_ok(
            &tx,
            req.id,
            &LlmProbeResult {
                ok: false,
                message: format!("{err:#}"),
            },
        ),
    }
}

pub fn handle_apply(req: RpcRequest, tx: Outbox) {
    let params: EditApplyParams = match serde_json::from_value(req.params) {
        Ok(p) => p,
        Err(err) => {
            send_err(&tx, req.id, -32602, format!("Invalid params: {err}"));
            return;
        }
    };
    match apply_to_file(&params) {
        Ok(res) => send_ok(&tx, req.id, &res),
        Err(err) => send_err(&tx, req.id, -32000, format!("Apply failed: {err:#}")),
    }
}

fn apply_to_file(params: &EditApplyParams) -> anyhow::Result<EditApplyResult> {
    let root = PathBuf::from(&params.workspace_root);
    let target = tnexus_agent::sandbox::resolve_safe_path(&root, &params.file_path)?;
    let original = std::fs::read_to_string(&target).unwrap_or_default();
    let applied = apply_snippet(&original, &params.snippet)?;
    let cp = CheckpointManager::create_snapshot(
        &root,
        "apply",
        &format!("Apply {}", params.file_path),
        std::slice::from_ref(&params.file_path),
    )?;
    if let Some(parent) = target.parent() {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::write(&target, &applied.content)?;
    Ok(EditApplyResult {
        file_path: params.file_path.clone(),
        applied: true,
        diff_summary: format!("{} ({})", applied.diff_summary, cp.id),
    })
}

fn extract_mock_facts(messages: &[ChatMessage]) -> Vec<String> {
    let mut facts = Vec::new();
    for msg in messages.iter().rev().take(8) {
        let text = msg.content.replace('\n', " ");
        for sentence in text.split(['.', '。', '!', '！']) {
            let clean = sentence.trim();
            if clean.len() < 16 {
                continue;
            }
            let lower = clean.to_ascii_lowercase();
            if lower.contains("prefer")
                || lower.contains("always")
                || lower.contains("never")
                || lower.contains("use ")
                || lower.contains("project")
                || lower.contains("workspace")
                || clean.contains("偏好")
                || clean.contains("不要")
                || clean.contains("必须")
                || clean.contains("项目")
            {
                facts.push(clean.chars().take(140).collect());
            }
        }
        if facts.len() >= 6 {
            break;
        }
    }
    if facts.is_empty() {
        facts.extend(
            messages
                .iter()
                .rev()
                .filter(|m| matches!(m.role, ChatRole::User))
                .take(2)
                .map(|m| {
                    m.content
                        .replace('\n', " ")
                        .trim()
                        .chars()
                        .take(120)
                        .collect()
                }),
        );
    }
    facts
}
