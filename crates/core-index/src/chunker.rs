use std::path::Path;
use tnexus_protocol::CodeChunk;

const MAX_FILE_BYTES: usize = 512 * 1024; // 512 KB
const TARGET_CHUNK_LINES: usize = 60;
const MAX_CHUNK_LINES: usize = 100;
const OVERLAP_LINES: usize = 8;

const ALLOWED_EXTENSIONS: &[&str] = &[
    "rs",
    "ts",
    "tsx",
    "js",
    "jsx",
    "mjs",
    "cjs",
    "py",
    "go",
    "java",
    "kt",
    "swift",
    "c",
    "h",
    "cc",
    "cpp",
    "hpp",
    "cs",
    "rb",
    "php",
    "sh",
    "zsh",
    "bash",
    "sql",
    "toml",
    "yaml",
    "yml",
    "json",
    "md",
    "html",
    "css",
    "scss",
    "vue",
    "svelte",
    "dockerfile",
    "Makefile",
];

pub fn is_indexable_path(path: &Path) -> bool {
    if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
        if matches!(
            name,
            "Dockerfile" | "Makefile" | "Cargo.toml" | "package.json"
        ) {
            return true;
        }
    }
    match path.extension().and_then(|e| e.to_str()) {
        Some(ext) => ALLOWED_EXTENSIONS
            .iter()
            .any(|allowed| allowed.eq_ignore_ascii_case(ext)),
        None => false,
    }
}

pub fn is_likely_binary(bytes: &[u8]) -> bool {
    if bytes.len() > MAX_FILE_BYTES {
        return true;
    }
    let probe_len = bytes.len().min(1024);
    bytes[..probe_len].contains(&0)
}

/// Structure-aware chunker: uses AST-aligned symbol block extraction for code files
/// and falls back to overlapping line windows for configs/docs.
pub fn chunk_source(rel_path: &str, content: &str) -> Vec<CodeChunk> {
    if let Some(ast_chunks) = crate::ast_chunker::chunk_ast_blocks(rel_path, content) {
        return ast_chunks;
    }
    let lines: Vec<&str> = content.lines().collect();
    if lines.is_empty() {
        return Vec::new();
    }

    let mut chunks = Vec::new();
    let mut start = 0usize;

    while start < lines.len() {
        let mut end = (start + TARGET_CHUNK_LINES).min(lines.len());

        // Try to extend slightly until the next top-level symbol boundary, up to MAX_CHUNK_LINES
        if end < lines.len() {
            let max_end = (start + MAX_CHUNK_LINES).min(lines.len());
            for (probe, line) in lines.iter().enumerate().take(max_end).skip(end) {
                if extract_symbol_name(line).is_some() {
                    end = probe;
                    break;
                }
            }
        }

        let slice = &lines[start..end];
        let symbol_name = slice.iter().find_map(|line| extract_symbol_name(line));

        chunks.push(CodeChunk {
            file_path: rel_path.to_string(),
            start_line: start + 1,
            end_line: end,
            symbol_name,
            content: slice.join("\n"),
        });

        if end >= lines.len() {
            break;
        }

        // Advance with a small overlap so cross-boundary context is preserved
        start = end.saturating_sub(OVERLAP_LINES);
        if start >= end {
            start = end;
        }
    }

    chunks
}

fn extract_symbol_name(line: &str) -> Option<String> {
    let trimmed = line.trim_start();
    let prefixes = [
        "pub async fn ",
        "pub fn ",
        "async fn ",
        "fn ",
        "pub struct ",
        "struct ",
        "pub enum ",
        "enum ",
        "pub trait ",
        "trait ",
        "impl ",
        "export async function ",
        "export function ",
        "async function ",
        "function ",
        "export class ",
        "class ",
        "export interface ",
        "interface ",
        "export type ",
        "def ",
        "async def ",
        "func ",
    ];

    for prefix in prefixes {
        if let Some(rest) = trimmed.strip_prefix(prefix) {
            let ident: String = rest
                .chars()
                .take_while(|c| {
                    c.is_alphanumeric() || *c == '_' || *c == ':' || *c == '<' || *c == '>'
                })
                .collect();
            if !ident.is_empty() {
                return Some(ident);
            }
        }
    }

    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn filters_binary_and_extracts_symbol() {
        assert!(is_likely_binary(&[0x00, 0x01, 0x02]));
        assert!(!is_likely_binary(b"pub fn hello() {}"));

        let chunks = chunk_source("src/lib.rs", "pub fn greet() {\n    // hi\n}\n");
        assert_eq!(chunks.len(), 1);
        assert_eq!(chunks[0].symbol_name.as_deref(), Some("greet"));
        assert_eq!(chunks[0].start_line, 1);
    }
}
