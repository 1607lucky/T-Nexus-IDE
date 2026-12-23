use super::*;

#[test]
fn exact_match_replaces_block() {
    let src = "fn main() {\n    let x = 1;\n}\n";
    let res = apply_search_replace(
        src,
        &[SearchReplaceBlock {
            search: "let x = 1;".into(),
            replace: "let x = 42;".into(),
        }],
    )
    .unwrap();
    assert_eq!(res.match_strategy, "exact");
    assert!(res.content.contains("let x = 42;"));
    assert!(res.diff_summary.contains("-    let x = 1;"));
    assert!(res.diff_summary.contains("+    let x = 42;"));
}

#[test]
fn indent_fuzzy_preserves_target_indentation() {
    let src = "fn demo() {\n        let a = 1;\n        let b = 2;\n}\n";
    let res = apply_search_replace(
        src,
        &[SearchReplaceBlock {
            search: "let a = 1;\nlet b = 2;".into(),
            replace: "let a = 10;\nlet b = 20;".into(),
        }],
    )
    .unwrap();
    assert_eq!(res.match_strategy, "indent-fuzzy");
    assert!(res
        .content
        .contains("        let a = 10;\n        let b = 20;"));
}

#[test]
fn rejects_ambiguous_fuzzy_matches_and_hints_nearest_line() {
    let dup = "fn a() {\n    let x = 1;\n}\nfn b() {\n    let x = 1;\n}\n";
    let err = apply_search_replace(
        dup,
        &[SearchReplaceBlock {
            search: "let x = 1;  ".into(),
            replace: "let x = 2;".into(),
        }],
    )
    .unwrap_err();
    assert!(err.to_string().contains("matched 2 locations"));

    let missing = apply_search_replace(
        "fn main() {\n    let alpha = 1;\n    let beta = 2;\n}\n",
        &[SearchReplaceBlock {
            search: "let alpha = 1;\nlet gamma = 3;".into(),
            replace: "let alpha = 9;".into(),
        }],
    )
    .unwrap_err();
    assert!(missing.to_string().contains("L2"));
}

#[test]
fn returns_error_when_block_missing() {
    let err = apply_search_replace(
        "fn main() {}",
        &[SearchReplaceBlock {
            search: "nonexistent()".into(),
            replace: "other()".into(),
        }],
    );
    assert!(err.is_err());
}

#[test]
fn rejects_empty_and_ambiguous_search_and_preserves_crlf() {
    assert!(apply_search_replace(
        "a\nb\n",
        &[SearchReplaceBlock {
            search: "".into(),
            replace: "x".into(),
        }]
    )
    .is_err());

    let ambig = apply_search_replace(
        "foo();\nfoo();\n",
        &[SearchReplaceBlock {
            search: "foo();".into(),
            replace: "bar();".into(),
        }],
    );
    assert!(ambig.is_err());

    let crlf = apply_search_replace(
        "line1\r\nline2\r\n",
        &[SearchReplaceBlock {
            search: "line2".into(),
            replace: "line2_new".into(),
        }],
    )
    .unwrap();
    assert_eq!(crlf.content, "line1\r\nline2_new\r\n");
}
