use tnexus_protocol::CodeChunk;

const MAX_BLOCK_LINES: usize = 120;

/// Extracts symbol-aligned blocks using balanced-brace tracking (Rust/TS/JS/Go/Java/C/C++)
/// or indentation tracking (Python). Returns `None` for non-code files so callers can fall back.
pub fn chunk_ast_blocks(rel_path: &str, content: &str) -> Option<Vec<CodeChunk>> {
    let ext = rel_path.rsplit('.').next()?.to_ascii_lowercase();
    let is_python = ext == "py";
    let is_brace_lang = matches!(
        ext.as_str(),
        "rs" | "ts"
            | "tsx"
            | "js"
            | "jsx"
            | "go"
            | "java"
            | "kt"
            | "swift"
            | "c"
            | "h"
            | "cc"
            | "cpp"
            | "hpp"
            | "cs"
    );
    if !is_python && !is_brace_lang {
        return None;
    }

    let lines: Vec<&str> = content.lines().collect();
    if lines.is_empty() {
        return Some(Vec::new());
    }

    let mut chunks = Vec::new();
    let mut i = 0usize;
    while i < lines.len() {
        if let Some(sym) = detect_symbol(lines[i]) {
            let end = if is_python {
                find_python_block_end(&lines, i)
            } else {
                find_brace_block_end(&lines, i)
            };
            let clamped_end = end.min(i + MAX_BLOCK_LINES).min(lines.len());
            chunks.push(CodeChunk {
                file_path: rel_path.to_string(),
                start_line: i + 1,
                end_line: clamped_end,
                symbol_name: Some(sym),
                content: lines[i..clamped_end].join("\n"),
            });
            i = clamped_end;
        } else {
            i += 1;
        }
    }

    if chunks.is_empty() {
        None
    } else {
        Some(chunks)
    }
}

fn find_brace_block_end(lines: &[&str], start: usize) -> usize {
    let mut depth: i32 = 0;
    let mut saw_open = false;
    let limit = (start + MAX_BLOCK_LINES).min(lines.len());
    for (idx, line) in lines.iter().enumerate().take(limit).skip(start) {
        for ch in line.chars() {
            if ch == '{' {
                depth += 1;
                saw_open = true;
            } else if ch == '}' {
                depth -= 1;
            }
        }
        if saw_open && depth <= 0 {
            return idx + 1;
        }
        if !saw_open && idx > start && line.trim_end().ends_with(';') {
            return idx + 1;
        }
    }
    limit
}

fn find_python_block_end(lines: &[&str], start: usize) -> usize {
    let base_indent = lines[start].len() - lines[start].trim_start().len();
    let limit = (start + MAX_BLOCK_LINES).min(lines.len());
    for (idx, line) in lines.iter().enumerate().take(limit).skip(start + 1) {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        let indent = line.len() - line.trim_start().len();
        if indent <= base_indent {
            return idx;
        }
    }
    limit
}

pub fn detect_symbol(line: &str) -> Option<String> {
    let trimmed = line.trim_start();
    let prefixes = [
        "pub async fn ",
        "pub(crate) async fn ",
        "pub(crate) fn ",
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
    fn extracts_balanced_rust_and_python_blocks() {
        let rust = "pub fn alpha() {\n    let x = 1;\n}\n\npub fn beta() {\n    let y = 2;\n}\n";
        let rs_chunks = chunk_ast_blocks("src/lib.rs", rust).unwrap();
        assert_eq!(rs_chunks.len(), 2);
        assert_eq!(rs_chunks[0].symbol_name.as_deref(), Some("alpha"));
        assert_eq!(rs_chunks[0].end_line, 3);
        assert_eq!(rs_chunks[1].symbol_name.as_deref(), Some("beta"));

        let py = "def foo():\n    return 1\n\ndef bar():\n    return 2\n";
        let py_chunks = chunk_ast_blocks("app.py", py).unwrap();
        assert_eq!(py_chunks.len(), 2);
        assert_eq!(py_chunks[0].symbol_name.as_deref(), Some("foo"));
        assert_eq!(py_chunks[1].symbol_name.as_deref(), Some("bar"));
    }
}
