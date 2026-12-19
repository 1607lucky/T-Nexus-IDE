use std::fs;
use std::time::Instant;

use tnexus_index::CodebaseIndex;

#[test]
fn scale_index_300_files_incremental_and_hybrid_search() {
    let pid = std::process::id();
    let data_dir = std::env::temp_dir().join(format!("tnexus-scale-data-{pid}"));
    let ws = std::env::temp_dir().join(format!("tnexus-scale-ws-{pid}"));
    let _ = fs::remove_dir_all(&data_dir);
    let _ = fs::remove_dir_all(&ws);
    std::env::set_var("TNEXUS_DATA_DIR", &data_dir);

    for i in 0..300 {
        let sub = ws.join(format!("pkg_{}", i % 10));
        fs::create_dir_all(&sub).expect("mkdir");
        let (ext, body) = match i % 4 {
            0 => (
                "rs",
                format!("pub fn compute_metric_{i}(x: i64) -> i64 {{\n    x * {i} + 1\n}}\n"),
            ),
            1 => (
                "ts",
                format!("export function formatReport{i}(val: number): string {{\n  return `rep-${{val}}-{i}`;\n}}\n"),
            ),
            2 => (
                "py",
                format!("def aggregate_batch_{i}(items):\n    return sum(items) + {i}\n"),
            ),
            _ => (
                "go",
                format!("package svc\nfunc HandleRoute{i}(id int) int {{ return id + {i} }}\n"),
            ),
        };
        fs::write(sub.join(format!("mod_{i}.{ext}")), body).expect("write");
    }

    let t0 = Instant::now();
    let full = CodebaseIndex::build_or_update(&ws).expect("full build");
    let full_ms = t0.elapsed().as_millis();
    assert_eq!(full.total_files, 300);
    assert!(full.total_chunks >= 300);
    assert!(full_ms < 10_000, "full 300-file index took {full_ms}ms");
    assert!(!ws.join(".t-nexus").exists(), "workspace must stay clean");

    let t1 = Instant::now();
    let inc = CodebaseIndex::build_or_update(&ws).expect("incremental noop");
    let inc_ms = t1.elapsed().as_millis();
    assert_eq!(inc.total_files, 300);
    assert!(inc_ms < 2_000, "incremental no-op rebuild took {inc_ms}ms");

    let hits = CodebaseIndex::search(&ws, "compute_metric_148", 5).expect("search");
    assert!(!hits.is_empty());
    assert!(
        hits[0].chunk.file_path.ends_with("mod_148.rs"),
        "expected mod_148.rs at top, got {}",
        hits[0].chunk.file_path
    );

    let _ = fs::remove_dir_all(&ws);
    let _ = fs::remove_dir_all(&data_dir);
}
