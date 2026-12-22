mod ast_chunker;
mod chunker;
mod hybrid;
mod manifest;
mod schema;

pub use hybrid::rerank_with_embeddings;

use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::Instant;

const MAX_INDEX_FILE_BYTES: u64 = 512 * 1024;

fn build_lock() -> &'static Mutex<()> {
    static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| Mutex::new(()))
}

use anyhow::{Context, Result};
use ignore::WalkBuilder;
use tantivy::collector::TopDocs;
use tantivy::query::QueryParser;
use tantivy::{doc, Index, IndexWriter, ReloadPolicy, TantivyDocument, Term};
use tracing::info;

use tnexus_protocol::{IndexStats, SearchHit};

use crate::chunker::{chunk_source, is_indexable_path, is_likely_binary};
use crate::manifest::{FileEntry, IndexManifest};
use crate::schema::{build_schema, doc_to_hit, IndexFields};

pub struct CodebaseIndex;

impl CodebaseIndex {
    fn index_dir(workspace_root: &Path) -> PathBuf {
        let canonical = workspace_root
            .canonicalize()
            .unwrap_or_else(|_| workspace_root.to_path_buf());
        let hash = blake3::hash(canonical.to_string_lossy().as_bytes()).to_hex();
        global_tnexus_dir()
            .join("workspaces")
            .join(&hash[..16])
            .join("index")
    }

    fn tantivy_dir(workspace_root: &Path) -> PathBuf {
        Self::index_dir(workspace_root).join("tantivy")
    }

    fn manifest_path(workspace_root: &Path) -> PathBuf {
        Self::index_dir(workspace_root).join("manifest.json")
    }

    fn open_or_create(workspace_root: &Path) -> Result<(Index, IndexFields)> {
        let dir = Self::tantivy_dir(workspace_root);
        fs::create_dir_all(&dir)?;
        let (schema, fields) = build_schema();

        let index = match Index::open_in_dir(&dir) {
            Ok(existing) => existing,
            Err(_) => Index::create_in_dir(&dir, schema)?,
        };
        Ok((index, fields))
    }

    /// Incrementally builds or updates the local Tantivy index for `workspace_root`.
    pub fn build_or_update(workspace_root: &Path) -> Result<IndexStats> {
        let _guard = build_lock().lock();
        let started = Instant::now();
        let root = workspace_root
            .canonicalize()
            .with_context(|| format!("Invalid workspace path: {}", workspace_root.display()))?;

        let (index, fields) = Self::open_or_create(&root)?;
        let manifest_file = Self::manifest_path(&root);
        let mut manifest = IndexManifest::load(&manifest_file);
        let mut writer = index.writer(32_000_000)?;

        let (total_files, indexed_files, skipped_files, seen_paths) =
            scan_and_index(&root, &fields, &mut writer, &mut manifest)?;

        prune_deleted(&fields, &mut writer, &mut manifest, &seen_paths);
        writer.commit()?;
        manifest.save(&manifest_file)?;

        let stats = IndexStats {
            workspace_root: root.to_string_lossy().to_string(),
            total_files,
            indexed_files,
            skipped_files,
            total_chunks: manifest.total_chunks(),
            elapsed_ms: started.elapsed().as_millis(),
        };

        info!(
            "Indexed {}: {} total, {} updated, {} skipped, {} chunks in {}ms",
            stats.workspace_root,
            stats.total_files,
            stats.indexed_files,
            stats.skipped_files,
            stats.total_chunks,
            stats.elapsed_ms
        );
        Ok(stats)
    }

    /// Reads the persisted index manifest for `workspace_root` without building.
    /// Returns `None` if the workspace has never been indexed.
    pub fn status(workspace_root: &Path) -> Option<IndexStats> {
        let root = workspace_root.canonicalize().ok()?;
        let manifest_file = Self::manifest_path(&root);
        if !manifest_file.is_file() {
            return None;
        }
        let manifest = IndexManifest::load(&manifest_file);
        if manifest.files.is_empty() {
            return None;
        }
        let total_files = manifest.files.len();
        let total_chunks = manifest.total_chunks();
        Some(IndexStats {
            workspace_root: root.to_string_lossy().to_string(),
            total_files,
            indexed_files: total_files,
            skipped_files: 0,
            total_chunks,
            elapsed_ms: 0,
        })
    }

    /// Searches indexed code chunks using Tantivy BM25 across file path, symbol name, and content.
    pub fn search(workspace_root: &Path, query_str: &str, top_k: usize) -> Result<Vec<SearchHit>> {
        if query_str.trim().is_empty() || top_k == 0 {
            return Ok(Vec::new());
        }

        let root = workspace_root
            .canonicalize()
            .with_context(|| format!("Invalid workspace path: {}", workspace_root.display()))?;

        if !Self::tantivy_dir(&root).exists() {
            Self::build_or_update(&root)?;
        }

        let (index, fields) = Self::open_or_create(&root)?;
        let reader = index
            .reader_builder()
            .reload_policy(ReloadPolicy::Manual)
            .try_into()?;
        let searcher = reader.searcher();

        let mut parser = QueryParser::for_index(
            &index,
            vec![fields.file_path_text, fields.symbol_name, fields.content],
        );
        parser.set_field_boost(fields.file_path_text, 2.0);
        parser.set_field_boost(fields.symbol_name, 3.0);
        parser.set_field_boost(fields.content, 1.0);

        let (query, _errors) = parser.parse_query_lenient(query_str);
        let candidate_k = (top_k * 4).max(top_k);
        let top_docs = searcher.search(&query, &TopDocs::with_limit(candidate_k))?;

        let mut hits = Vec::with_capacity(top_docs.len());
        for (score, doc_addr) in top_docs {
            let retrieved: TantivyDocument = searcher.doc(doc_addr)?;
            hits.push(doc_to_hit(&retrieved, &fields, score));
        }
        Ok(hybrid::rerank_hybrid_rrf(query_str, hits, top_k))
    }

    /// Formats retrieved code chunks into a concise system context block for LLM prompts.
    pub fn format_context_prompt(hits: &[SearchHit]) -> String {
        schema::format_context_prompt(hits)
    }
}

fn scan_and_index(
    root: &Path,
    fields: &IndexFields,
    writer: &mut IndexWriter,
    manifest: &mut IndexManifest,
) -> Result<(usize, usize, usize, HashSet<String>)> {
    let mut seen_paths = HashSet::new();
    let mut total_files = 0usize;
    let mut indexed_files = 0usize;
    let mut skipped_files = 0usize;

    let walker = WalkBuilder::new(root)
        .hidden(false)
        .git_ignore(true)
        .git_global(true)
        .git_exclude(true)
        .add_custom_ignore_filename(".t-nexusignore")
        .add_custom_ignore_filename(".cursorignore")
        .add_custom_ignore_filename(".cursorindexingignore")
        .filter_entry(|entry| {
            let name = entry.file_name().to_string_lossy();
            !is_excluded_entry(&name)
        })
        .build();

    for entry in walker.flatten() {
        if !entry.file_type().map(|ft| ft.is_file()).unwrap_or(false) {
            continue;
        }
        let path = entry.path();
        if !is_indexable_path(path) {
            continue;
        }
        if entry
            .metadata()
            .is_ok_and(|m| m.len() > MAX_INDEX_FILE_BYTES)
        {
            continue;
        }
        let Ok(rel) = path.strip_prefix(root) else {
            continue;
        };
        let rel_path = rel.to_string_lossy().replace('\\', "/");

        let Ok(bytes) = fs::read(path) else {
            continue;
        };
        if is_likely_binary(&bytes) {
            continue;
        }

        total_files += 1;
        seen_paths.insert(rel_path.clone());

        let hash = blake3::hash(&bytes).to_hex().to_string();
        if manifest
            .files
            .get(&rel_path)
            .is_some_and(|p| p.hash == hash)
        {
            skipped_files += 1;
            continue;
        }

        writer.delete_term(Term::from_field_text(fields.file_path_exact, &rel_path));
        let content = String::from_utf8_lossy(&bytes);
        let chunks = chunk_source(&rel_path, &content);
        let chunk_count = chunks.len();

        for chunk in chunks {
            writer.add_document(doc!(
                fields.file_path_exact => chunk.file_path.as_str(),
                fields.file_path_text => chunk.file_path.as_str(),
                fields.symbol_name => chunk.symbol_name.as_deref().unwrap_or(""),
                fields.start_line => chunk.start_line as u64,
                fields.end_line => chunk.end_line as u64,
                fields.content => chunk.content.as_str(),
            ))?;
        }

        manifest
            .files
            .insert(rel_path, FileEntry { hash, chunk_count });
        indexed_files += 1;
    }

    Ok((total_files, indexed_files, skipped_files, seen_paths))
}

fn global_tnexus_dir() -> PathBuf {
    if let Ok(dir) = std::env::var("TNEXUS_DATA_DIR") {
        if !dir.trim().is_empty() {
            return PathBuf::from(dir);
        }
    }
    if let Ok(home) = std::env::var("HOME").or_else(|_| std::env::var("USERPROFILE")) {
        return PathBuf::from(home).join(".t-nexus");
    }
    std::env::temp_dir().join("t-nexus")
}

fn is_excluded_entry(name: &str) -> bool {
    if matches!(
        name,
        ".git"
            | ".t-nexus"
            | "node_modules"
            | "target"
            | "dist"
            | ".next"
            | "build"
            | "id_rsa"
            | "id_ed25519"
            | "credentials.json"
            | ".npmrc"
            | ".netrc"
    ) {
        return true;
    }
    let lower = name.to_ascii_lowercase();
    if (lower == ".env" || lower.starts_with(".env."))
        && !matches!(
            lower.as_str(),
            ".env.example" | ".env.sample" | ".env.template"
        )
    {
        return true;
    }
    lower.ends_with(".pem")
        || lower.ends_with(".key")
        || lower.ends_with(".p12")
        || lower.ends_with(".pfx")
}

fn prune_deleted(
    fields: &IndexFields,
    writer: &mut IndexWriter,
    manifest: &mut IndexManifest,
    seen_paths: &HashSet<String>,
) {
    let deleted: Vec<String> = manifest
        .files
        .keys()
        .filter(|k| !seen_paths.contains(*k))
        .cloned()
        .collect();
    for removed in deleted {
        writer.delete_term(Term::from_field_text(fields.file_path_exact, &removed));
        manifest.files.remove(&removed);
    }
}
