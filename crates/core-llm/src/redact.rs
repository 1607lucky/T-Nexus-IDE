use tnexus_protocol::ChatMessage;

const TOKEN_PREFIXES: &[(&str, usize)] = &[
    ("sk-proj-", 20),
    ("sk-ant-", 20),
    ("sk-", 20),
    ("ghp_", 20),
    ("github_pat_", 20),
    ("xoxb-", 20),
    ("AKIA", 16),
];

/// Redacts high-confidence API keys, tokens, and PEM private keys before outbound LLM calls.
pub fn redact_secrets(input: &str) -> String {
    let mut out = redact_pem_blocks(input);
    for &(prefix, min_len) in TOKEN_PREFIXES {
        out = redact_prefixed_tokens(&out, prefix, min_len);
    }
    out
}

pub fn redact_messages(messages: &[ChatMessage]) -> Vec<ChatMessage> {
    messages
        .iter()
        .map(|m| {
            let mut cloned = m.clone();
            if !cloned.content.is_empty() {
                cloned.content = redact_secrets(&cloned.content);
            }
            cloned
        })
        .collect()
}

fn redact_pem_blocks(input: &str) -> String {
    let mut result = String::with_capacity(input.len());
    let mut rest = input;

    while let Some(start) = rest.find("-----BEGIN ") {
        result.push_str(&rest[..start]);
        let after_start = &rest[start..];
        if let Some(header_end) = after_start.find("PRIVATE KEY-----") {
            let body_offset = header_end + "PRIVATE KEY-----".len();
            if let Some(end_marker) = after_start[body_offset..].find("-----END ") {
                let end_tail = &after_start[body_offset + end_marker..];
                if let Some(closing) = end_tail.find("-----") {
                    let tail_after = &end_tail[closing + 5..];
                    if let Some(closing2) = tail_after.find("-----") {
                        result.push_str("[REDACTED_PRIVATE_KEY]");
                        rest = &tail_after[closing2 + 5..];
                        continue;
                    }
                }
            }
        }
        result.push_str("-----BEGIN ");
        rest = &rest[start + "-----BEGIN ".len()..];
    }

    result.push_str(rest);
    result
}

fn redact_prefixed_tokens(input: &str, prefix: &str, min_len: usize) -> String {
    let mut result = String::with_capacity(input.len());
    let mut rest = input;

    while let Some(idx) = rest.find(prefix) {
        result.push_str(&rest[..idx]);
        let candidate = &rest[idx..];
        let tok_len = candidate
            .bytes()
            .take_while(|b| b.is_ascii_alphanumeric() || *b == b'_' || *b == b'-')
            .count();

        if tok_len >= min_len {
            result.push_str("[REDACTED_SECRET]");
            rest = &candidate[tok_len..];
        } else {
            result.push_str(prefix);
            rest = &candidate[prefix.len()..];
        }
    }

    result.push_str(rest);
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn redacts_api_keys_and_tokens() {
        let raw = "OPENAI_API_KEY=sk-1234567890abcdefghijklmno\nGH=ghp_abcdefghijklmnopqrstuvwxyz1234\nAWS=AKIAIOSFODNN7EXAMPLE";
        let clean = redact_secrets(raw);
        assert!(!clean.contains("sk-1234567890"));
        assert!(!clean.contains("ghp_abcdef"));
        assert!(!clean.contains("AKIAIOSFODNN7EXAMPLE"));
        assert!(clean.contains("OPENAI_API_KEY=[REDACTED_SECRET]"));
    }

    #[test]
    fn redacts_pem_private_key_and_preserves_normal_code() {
        let raw = "fn main() {}\n-----BEGIN RSA PRIVATE KEY-----\nMIIEpAIBAAKCAQEA\n-----END RSA PRIVATE KEY-----\nlet x = 42;";
        let clean = redact_secrets(raw);
        assert!(clean.contains("fn main() {}"));
        assert!(clean.contains("[REDACTED_PRIVATE_KEY]"));
        assert!(clean.contains("let x = 42;"));
        assert!(!clean.contains("MIIEpAIBAAKCAQEA"));
    }
}
