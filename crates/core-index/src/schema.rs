use tantivy::schema::{Field, Schema, Value, STORED, STRING, TEXT};
use tantivy::TantivyDocument;
use tnexus_protocol::{CodeChunk, SearchHit};

pub struct IndexFields {
    pub file_path_exact: Field,
    pub file_path_text: Field,
    pub symbol_name: Field,
    pub start_line: Field,
    pub end_line: Field,
    pub content: Field,
}

pub fn build_schema() -> (Schema, IndexFields) {
    let mut builder = Schema::builder();
    let file_path_exact = builder.add_text_field("file_path_exact", STRING | STORED);
    let file_path_text = builder.add_text_field("file_path_text", TEXT);
    let symbol_name = builder.add_text_field("symbol_name", TEXT | STORED);
    let start_line = builder.add_u64_field("start_line", STORED);
    let end_line = builder.add_u64_field("end_line", STORED);
    let content = builder.add_text_field("content", TEXT | STORED);

    let schema = builder.build();
    let fields = IndexFields {
        file_path_exact,
        file_path_text,
        symbol_name,
        start_line,
        end_line,
        content,
    };
    (schema, fields)
}

pub fn doc_to_hit(retrieved: &TantivyDocument, fields: &IndexFields, score: f32) -> SearchHit {
    let file_path = retrieved
        .get_first(fields.file_path_exact)
        .and_then(|v| v.as_str())
        .unwrap_or_default()
        .to_string();
    let symbol_raw = retrieved
        .get_first(fields.symbol_name)
        .and_then(|v| v.as_str())
        .unwrap_or_default();
    let symbol_name = if symbol_raw.is_empty() {
        None
    } else {
        Some(symbol_raw.to_string())
    };
    let start_line = retrieved
        .get_first(fields.start_line)
        .and_then(|v| v.as_u64())
        .unwrap_or(1) as usize;
    let end_line = retrieved
        .get_first(fields.end_line)
        .and_then(|v| v.as_u64())
        .unwrap_or(start_line as u64) as usize;
    let content = retrieved
        .get_first(fields.content)
        .and_then(|v| v.as_str())
        .unwrap_or_default()
        .to_string();

    SearchHit {
        chunk: CodeChunk {
            file_path,
            start_line,
            end_line,
            symbol_name,
            content,
        },
        score,
    }
}

pub fn format_context_prompt(hits: &[SearchHit]) -> String {
    if hits.is_empty() {
        return String::new();
    }
    let mut out = format!("Found {} relevant code snippet(s):\n\n", hits.len());
    for hit in hits {
        let c = &hit.chunk;
        let sym = c
            .symbol_name
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .map(|s| format!(" · {s}"))
            .unwrap_or_default();
        out.push_str(&format!(
            "### {} (L{}-L{}{})\n```\n{}\n```\n\n",
            c.file_path, c.start_line, c.end_line, sym, c.content
        ));
    }
    out
}
