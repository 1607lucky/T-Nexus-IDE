use std::path::Path;
use std::process::Command;

use anyhow::{bail, Context, Result};
use axum::Json;
use base64::Engine;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

const MAX_UPLOAD_BYTES: usize = 16 * 1024 * 1024;
const MAX_EXTRACTED_CHARS: usize = 32_000;

#[derive(Debug, Deserialize)]
pub struct ExtractAttachmentBody {
    pub name: String,
    pub data_base64: String,
}

#[derive(Debug, Serialize)]
pub struct ExtractAttachmentResult {
    pub name: String,
    pub content: String,
    pub truncated: bool,
    pub chars: usize,
}

pub async fn read_workspace_image(
    state: &crate::host::HostState,
    payload: &Value,
) -> Result<Vec<Value>> {
    let file_path = payload
        .get("filePath")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    if file_path.is_empty() {
        return Ok(vec![]);
    }
    let mut workspace = crate::context::resolve_payload_workspace(state, payload).await;
    if workspace.primary.is_none() {
        let unbound = crate::paths::tnexus_home()
            .join("unbound")
            .display()
            .to_string();
        workspace = crate::workspace::WorkspaceState {
            roots: vec![unbound.clone()],
            primary: Some(unbound),
            ..Default::default()
        };
    }
    match crate::files::read_image_data_url(&workspace, file_path) {
        Some(data_url) => Ok(vec![json!({
            "type": "ui/generatedImage",
            "payload": { "filePath": file_path, "dataUrl": data_url }
        })]),
        None => Ok(vec![]),
    }
}

pub async fn post_extract(
    Json(body): Json<ExtractAttachmentBody>,
) -> std::result::Result<Json<Value>, crate::http::AppError> {
    let name = sanitize_name(&body.name);
    let raw = base64::engine::general_purpose::STANDARD
        .decode(body.data_base64.trim())
        .context("Invalid base64 attachment payload")?;
    if raw.len() > MAX_UPLOAD_BYTES {
        return Err(crate::http::AppError::from(anyhow::anyhow!(
            "文件过大（超过 16 MB 上限）"
        )));
    }
    let name_for_task = name.clone();
    let extracted = tokio::task::spawn_blocking(move || extract_bytes(&name_for_task, &raw))
        .await
        .context("attachment extract task failed")??;
    let (content, truncated) = clip_chars(&extracted, MAX_EXTRACTED_CHARS);
    let chars = content.chars().count();
    Ok(Json(json!(ExtractAttachmentResult {
        name,
        content,
        truncated,
        chars,
    })))
}

fn sanitize_name(raw: &str) -> String {
    let trimmed = raw.trim();
    let base = trimmed.rsplit(['/', '\\']).next().unwrap_or(trimmed).trim();
    if base.is_empty() {
        "attachment".to_string()
    } else {
        base.to_string()
    }
}

pub fn extract_bytes(name: &str, bytes: &[u8]) -> Result<String> {
    let ext = Path::new(name)
        .extension()
        .and_then(|e| e.to_str())
        .map(str::to_ascii_lowercase)
        .unwrap_or_default();
    match ext.as_str() {
        "pdf" => extract_pdf(bytes),
        "docx" => extract_docx(bytes),
        "doc" | "rtf" | "odt" | "pages" => extract_via_textutil(&ext, bytes),
        _ => extract_plain_text(name, bytes),
    }
}

fn extract_pdf(bytes: &[u8]) -> Result<String> {
    let text = pdf_extract::extract_text_from_mem(bytes)
        .context("无法解析 PDF 文本（可能是纯扫描图片型 PDF）")?;
    let trimmed = text.trim();
    if trimmed.is_empty() {
        bail!("PDF 未提取到可读文字（可能是扫描件图片）");
    }
    Ok(trimmed.to_string())
}

fn extract_docx(bytes: &[u8]) -> Result<String> {
    let tmp = write_temp_file("docx", bytes)?;
    let path = tmp.path();
    if let Ok(xml) = read_docx_xml(path) {
        let text = docx_xml_to_text(&xml);
        if !text.trim().is_empty() {
            return Ok(text);
        }
    }
    extract_via_textutil("docx", bytes)
}

fn read_docx_xml(path: &Path) -> Result<String> {
    #[cfg(not(windows))]
    {
        let out = Command::new("unzip")
            .args(["-p", &path.display().to_string(), "word/document.xml"])
            .output()
            .context("run unzip")?;
        if !out.status.success() {
            bail!("unzip failed");
        }
        Ok(String::from_utf8_lossy(&out.stdout).into_owned())
    }
    #[cfg(windows)]
    {
        let script = format!(
            "Add-Type -AssemblyName System.IO.Compression.FileSystem; \
             $z=[System.IO.Compression.ZipFile]::OpenRead('{}'); \
             $e=$z.GetEntry('word/document.xml'); \
             $r=New-Object System.IO.StreamReader($e.Open()); \
             $r.ReadToEnd(); $r.Close(); $z.Dispose()",
            path.display().to_string().replace('\'', "''")
        );
        let out = Command::new("powershell")
            .args(["-NoProfile", "-Command", &script])
            .output()
            .context("run powershell")?;
        if !out.status.success() {
            bail!("powershell unzip failed");
        }
        Ok(String::from_utf8_lossy(&out.stdout).into_owned())
    }
}

fn extract_via_textutil(ext: &str, bytes: &[u8]) -> Result<String> {
    let tmp = write_temp_file(ext, bytes)?;
    let out = Command::new("textutil")
        .args([
            "-convert",
            "txt",
            "-stdout",
            &tmp.path().display().to_string(),
        ])
        .output()
        .context("无法调用系统文档解析工具 textutil")?;
    if !out.status.success() {
        bail!("解析 .{ext} 文档失败");
    }
    let text = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if text.is_empty() {
        bail!(".{ext} 文档内容为空");
    }
    Ok(text)
}

fn extract_plain_text(name: &str, bytes: &[u8]) -> Result<String> {
    let sample = &bytes[..bytes.len().min(4096)];
    if sample.contains(&0) {
        bail!("暂不支持直接解析此二进制文件 `{name}`，请转换为文本、Markdown、PDF 或 Word (.docx) 后再上传");
    }
    Ok(String::from_utf8_lossy(bytes).into_owned())
}

struct TempAttachment(std::path::PathBuf);

impl TempAttachment {
    fn path(&self) -> &Path {
        &self.0
    }
}

impl Drop for TempAttachment {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

fn write_temp_file(ext: &str, bytes: &[u8]) -> Result<TempAttachment> {
    let id = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let path = std::env::temp_dir().join(format!("tnexus-att-{}-{id}.{ext}", std::process::id()));
    std::fs::write(&path, bytes).context("write temp attachment")?;
    Ok(TempAttachment(path))
}

/// Converts Word `word/document.xml` into readable plain text preserving paragraphs and tabs.
pub fn docx_xml_to_text(xml: &str) -> String {
    let with_breaks = xml
        .replace("</w:p>", "\n")
        .replace("</w:tr>", "\n")
        .replace("</w:tc>", "\t")
        .replace("<w:tab/>", "\t")
        .replace("<w:br/>", "\n");
    let mut out = String::with_capacity(with_breaks.len() / 2);
    let mut in_tag = false;
    for ch in with_breaks.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => out.push(ch),
            _ => {}
        }
    }
    let decoded = decode_xml_entities(&out);
    let lines: Vec<&str> = decoded
        .lines()
        .map(str::trim_end)
        .filter(|l| !l.trim().is_empty())
        .collect();
    lines.join("\n")
}

fn decode_xml_entities(input: &str) -> String {
    input
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&apos;", "'")
}

fn clip_chars(text: &str, max_chars: usize) -> (String, bool) {
    let count = text.chars().count();
    if count <= max_chars {
        return (text.to_string(), false);
    }
    let prefix: String = text.chars().take(max_chars).collect();
    (
        format!("{prefix}\n\n... [文档较长，已截断前 {max_chars} 字，共 {count} 字]"),
        true,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_paragraphs_and_entities_from_docx_xml() {
        let xml = r#"<w:document><w:body><w:p><w:r><w:t>Ethoca &amp; 方案</w:t></w:r></w:p><w:p><w:r><w:t>第二段 &lt;v1&gt;</w:t></w:r></w:p></w:body></w:document>"#;
        assert_eq!(docx_xml_to_text(xml), "Ethoca & 方案\n第二段 <v1>");
    }

    #[test]
    fn rejects_binary_with_nul_bytes() {
        assert!(extract_bytes("demo.bin", &[0x89, 0x50, 0x00, 0x47]).is_err());
        assert_eq!(extract_bytes("note.md", b"# Hello").unwrap(), "# Hello");
    }
}
