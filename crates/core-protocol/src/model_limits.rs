//! Automatic model context-window resolution and overflow-error parsing.
//!
//! Priority order for resolving a model's effective context window:
//! 1. Explicit user override (`manual`)
//! 2. Provider-reported metadata (`probed`, e.g. from `/v1/models` or learned at runtime)
//! 3. Built-in model capability table (`builtin`)
//! 4. Safe fallback (`128_000`)

use serde::{Deserialize, Serialize};

pub const DEFAULT_CONTEXT_WINDOW_TOKENS: u64 = 128_000;
const MIN_VALID_WINDOW_TOKENS: u64 = 2_048;
const MAX_VALID_WINDOW_TOKENS: u64 = 10_000_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ContextWindowSource {
    Manual,
    Probed,
    Builtin,
    Default,
}

impl ContextWindowSource {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Manual => "manual",
            Self::Probed => "probed",
            Self::Builtin => "builtin",
            Self::Default => "default",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct ResolvedContextWindow {
    pub tokens: u64,
    pub source: ContextWindowSource,
}

pub fn resolve_context_window(
    model: &str,
    manual: Option<u64>,
    probed: Option<u64>,
) -> ResolvedContextWindow {
    if let Some(tokens) = manual.filter(|&v| v >= 1_000) {
        return ResolvedContextWindow {
            tokens,
            source: ContextWindowSource::Manual,
        };
    }
    if let Some(tokens) = probed.filter(|&v| v >= 1_000) {
        return ResolvedContextWindow {
            tokens,
            source: ContextWindowSource::Probed,
        };
    }
    if let Some(tokens) = builtin_context_window(model) {
        return ResolvedContextWindow {
            tokens,
            source: ContextWindowSource::Builtin,
        };
    }
    ResolvedContextWindow {
        tokens: DEFAULT_CONTEXT_WINDOW_TOKENS,
        source: ContextWindowSource::Default,
    }
}

/// Normalizes a model identifier (stripping provider prefixes like `anthropic/`
/// or `openai/`) and looks up its known context window in tokens.
pub fn builtin_context_window(model: &str) -> Option<u64> {
    let lower = model.trim().to_ascii_lowercase();
    if lower.is_empty() || lower == "mock" {
        return None;
    }
    let name = lower.rsplit('/').next().unwrap_or(&lower);

    if name.starts_with("gemini-2.5")
        || name.starts_with("gemini-2.0")
        || name.starts_with("gemini-1.5")
        || name.starts_with("gemini-3")
    {
        return Some(1_048_576);
    }
    if name.starts_with("gpt-4.1") {
        return Some(1_047_576);
    }
    if name.starts_with("gpt-5") {
        return Some(400_000);
    }
    if name.starts_with("claude-3")
        || name.starts_with("claude-4")
        || name.starts_with("claude-sonnet")
        || name.starts_with("claude-opus")
        || name.starts_with("claude-haiku")
    {
        return Some(200_000);
    }
    if name.starts_with("o1") || name.starts_with("o3") || name.starts_with("o4") {
        return Some(200_000);
    }
    if name.starts_with("llama-4") || name.starts_with("llama4") {
        return Some(1_000_000);
    }
    if name.starts_with("grok-3") || name.starts_with("grok-4") {
        return Some(131_072);
    }
    if name.starts_with("moonshot-v1-8k") {
        return Some(8_192);
    }
    if name.starts_with("moonshot-v1-32k") {
        return Some(32_768);
    }
    if name.starts_with("gpt-4o")
        || name.starts_with("gpt-4-turbo")
        || name.starts_with("gpt-4-0125")
        || name.starts_with("gpt-4-1106")
        || name.starts_with("deepseek")
        || name.starts_with("glm-4")
        || name.starts_with("glm-5")
        || name.starts_with("qwen3")
        || name.starts_with("qwen2.5")
        || name.starts_with("qwen-2.5")
        || name.starts_with("qwen-max")
        || name.starts_with("qwen-plus")
        || name.starts_with("qwen-turbo")
        || name.starts_with("qwq")
        || name.starts_with("kimi")
        || name.starts_with("moonshot-v1-128k")
        || name.starts_with("llama-3.1")
        || name.starts_with("llama-3.2")
        || name.starts_with("llama-3.3")
        || name.starts_with("mistral-large")
        || name.starts_with("codestral")
        || name.starts_with("devstral")
    {
        return Some(128_000);
    }
    None
}

/// Returns `true` when an LLM provider error indicates the prompt exceeded the
/// model's context window.
pub fn is_context_overflow_error(err_text: &str) -> bool {
    let lower = err_text.to_ascii_lowercase();
    const PATTERNS: &[&str] = &[
        "context_length_exceeded",
        "maximum context length",
        "context length",
        "context window",
        "prompt is too long",
        "input is too long",
        "too many tokens",
        "max_prompt_tokens",
        "exceeds the maximum number of tokens",
        "token limit exceeded",
    ];
    PATTERNS.iter().any(|p| lower.contains(p))
}

/// Extracts a provider-reported context window token limit from an overflow
/// error message when present (e.g. `maximum context length is 32768 tokens`
/// or `prompt is too long: 210000 tokens > 200000 maximum`).
pub fn parse_context_limit_from_error(err_text: &str) -> Option<u64> {
    if !is_context_overflow_error(err_text) {
        return None;
    }
    let lower = err_text.to_ascii_lowercase();
    const ANCHORS: &[&str] = &[
        "maximum context length is ",
        "maximum context length: ",
        "context window of ",
        "context length of ",
        "max context length is ",
        "max_model_len ",
        "tokens > ",
        "maximum of ",
        "limit is ",
        "limit of ",
    ];
    for anchor in ANCHORS {
        if let Some(pos) = lower.find(anchor) {
            let tail = &lower[pos + anchor.len()..];
            if let Some(n) = parse_leading_token_count(tail) {
                return Some(n);
            }
        }
    }
    None
}

fn parse_leading_token_count(s: &str) -> Option<u64> {
    let trimmed = s.trim_start();
    let digits: String = trimmed
        .chars()
        .take_while(|c| c.is_ascii_digit() || *c == ',' || *c == '_')
        .filter(|c| c.is_ascii_digit())
        .collect();
    if digits.is_empty() {
        return None;
    }
    let value = digits.parse::<u64>().ok()?;
    (MIN_VALID_WINDOW_TOKENS..=MAX_VALID_WINDOW_TOKENS)
        .contains(&value)
        .then_some(value)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_by_priority_manual_probed_builtin_default() {
        let r1 = resolve_context_window("claude-sonnet-4", Some(64_000), Some(100_000));
        assert_eq!(r1.tokens, 64_000);
        assert_eq!(r1.source, ContextWindowSource::Manual);

        let r2 = resolve_context_window("claude-sonnet-4", None, Some(100_000));
        assert_eq!(r2.tokens, 100_000);
        assert_eq!(r2.source, ContextWindowSource::Probed);

        let r3 = resolve_context_window("anthropic/claude-sonnet-4", None, None);
        assert_eq!(r3.tokens, 200_000);
        assert_eq!(r3.source, ContextWindowSource::Builtin);

        let r4 = resolve_context_window("my-custom-local-model", None, None);
        assert_eq!(r4.tokens, DEFAULT_CONTEXT_WINDOW_TOKENS);
        assert_eq!(r4.source, ContextWindowSource::Default);
    }

    #[test]
    fn recognizes_major_model_families() {
        assert_eq!(builtin_context_window("gemini-2.5-pro"), Some(1_048_576));
        assert_eq!(builtin_context_window("gpt-4.1-mini"), Some(1_047_576));
        assert_eq!(builtin_context_window("glm-5.3-flash"), Some(128_000));
        assert_eq!(builtin_context_window("deepseek-v4.1-flash"), Some(128_000));
        assert_eq!(builtin_context_window("moonshot-v1-32k"), Some(32_768));
        assert_eq!(builtin_context_window("mock"), None);
    }

    #[test]
    fn parses_limit_from_provider_overflow_errors() {
        assert_eq!(
            parse_context_limit_from_error(
                "This model's maximum context length is 32768 tokens. However, your messages resulted in 41200 tokens."
            ),
            Some(32_768)
        );
        assert_eq!(
            parse_context_limit_from_error("prompt is too long: 215000 tokens > 200000 maximum"),
            Some(200_000)
        );
        assert_eq!(
            parse_context_limit_from_error("HTTP 500 internal server error"),
            None
        );
    }
}
