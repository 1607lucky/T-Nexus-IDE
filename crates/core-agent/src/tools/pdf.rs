use std::fs;
use std::path::Path;

use anyhow::{bail, Context, Result};

const MAX_PDF_BYTES: u64 = 10 * 1024 * 1024;
const MAX_PDF_CHARS: usize = 12_000;

pub(crate) fn read_pdf_text(rel: &str, target: &Path) -> Result<String> {
    let meta = fs::metadata(target).with_context(|| format!("Failed to stat PDF {rel}"))?;
    if meta.len() > MAX_PDF_BYTES {
        bail!(
            "PDF {rel} is too large ({} bytes, limit {} bytes)",
            meta.len(),
            MAX_PDF_BYTES
        );
    }
    let bytes = fs::read(target).with_context(|| format!("Failed to read PDF {rel}"))?;
    let extracted = std::panic::catch_unwind(|| pdf_extract::extract_text_from_mem(&bytes))
        .map_err(|_| anyhow::anyhow!("PDF parser panicked while reading {rel}"))?;
    let text =
        extracted.map_err(|err| anyhow::anyhow!("Failed to extract text from PDF {rel}: {err}"))?;
    if text.trim().is_empty() {
        return Ok(format!(
            "PDF {rel}: no extractable text ({} bytes).",
            bytes.len()
        ));
    }
    Ok(format!(
        "PDF:{rel}\n{}",
        clip_pdf_text(&text, MAX_PDF_CHARS)
    ))
}

fn clip_pdf_text(text: &str, max_bytes: usize) -> String {
    if text.len() <= max_bytes {
        return text.to_string();
    }
    let mut end = max_bytes;
    while end > 0 && !text.is_char_boundary(end) {
        end -= 1;
    }
    format!("{}\n... [pdf truncated]", &text[..end])
}

#[cfg(test)]
mod tests {
    use super::*;

    fn minimal_pdf(text: &str) -> Vec<u8> {
        let content = format!("BT /F1 12 Tf 72 720 Td ({text}) Tj ET");
        let objects = [
            "<< /Type /Catalog /Pages 2 0 R >>".to_string(),
            "<< /Type /Pages /Kids [3 0 R] /Count 1 >>".to_string(),
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>".to_string(),
            "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>".to_string(),
            format!(
                "<< /Length {} >>\nstream\n{}\nendstream",
                content.len(),
                content
            ),
        ];
        let mut pdf = String::from("%PDF-1.4\n");
        let mut offsets = Vec::new();
        for (i, obj) in objects.iter().enumerate() {
            offsets.push(pdf.len());
            pdf.push_str(&format!("{} 0 obj\n{}\nendobj\n", i + 1, obj));
        }
        let xref_pos = pdf.len();
        pdf.push_str(&format!(
            "xref\n0 {}\n0000000000 65535 f \n",
            objects.len() + 1
        ));
        for off in offsets {
            pdf.push_str(&format!("{off:010} 00000 n \n"));
        }
        pdf.push_str(&format!(
            "trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{xref_pos}\n%%EOF\n",
            objects.len() + 1
        ));
        pdf.into_bytes()
    }

    #[test]
    fn extracts_text_from_pdf_with_mature_parser() {
        let path =
            std::env::temp_dir().join(format!("tnexus-pdf-extract-{}.pdf", std::process::id()));
        fs::write(&path, minimal_pdf("Hello PDF")).expect("write pdf");
        let out = read_pdf_text("sample.pdf", &path).expect("extract");
        let _ = fs::remove_file(&path);
        assert!(out.starts_with("PDF:sample.pdf"));
        assert!(out.contains("Hello PDF"));
    }

    #[test]
    fn clip_respects_utf8_boundary() {
        let text = "中".repeat(5_000);
        let clipped = clip_pdf_text(&text, 12_000);
        assert!(clipped.ends_with("[pdf truncated]"));
        assert!(clipped.is_char_boundary(clipped.len()));
    }

    #[test]
    fn rejects_malformed_pdf_without_panicking() {
        let path = std::env::temp_dir().join(format!("tnexus-pdf-bad-{}.pdf", std::process::id()));
        fs::write(&path, b"%PDF-1.4\ncorrupt garbage").expect("write bad pdf");
        let res = read_pdf_text("bad.pdf", &path);
        let _ = fs::remove_file(&path);
        assert!(res.is_err());
    }
}
